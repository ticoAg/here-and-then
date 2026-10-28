package expo.modules.mediaindex

import java.time.LocalDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException

/**
 * Pure normalisation of raw EXIF values into the platform-neutral fields of the media-index
 * contract. Nothing here touches Android APIs, so it runs in plain JVM unit tests.
 */
object ExifParsing {
  private val EXIF_DATE_TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy:MM:dd HH:mm:ss")

  /** `lat`/`lng` in WGS-84 degrees, or null. (0, 0) is treated as "no fix", not as a location. */
  fun location(lat: Double?, lng: Double?): Pair<Double, Double>? {
    if (lat == null || lng == null) return null
    if (!lat.isFinite() || !lng.isFinite()) return null
    if (lat < -90.0 || lat > 90.0 || lng < -180.0 || lng > 180.0) return null
    if (lat == 0.0 && lng == 0.0) return null
    return lat to lng
  }

  /** GPSImgDirection in degrees clockwise from north, normalised to [0, 360), or null. */
  fun heading(raw: Double?): Double? {
    if (raw == null || !raw.isFinite() || raw < 0.0 || raw > 360.0) return null
    return if (raw == 360.0) 0.0 else raw
  }

  /** OffsetTimeOriginal such as "+09:00" or "-03:30" to minutes east of UTC. Null if malformed. */
  fun offsetMinutes(raw: String?): Int? {
    val s = raw?.trim() ?: return null
    val m = Regex("^([+-])(\\d{2}):(\\d{2})$").matchEntire(s) ?: return null
    val hours = m.groupValues[2].toInt()
    val minutes = m.groupValues[3].toInt()
    if (hours > 14 || minutes > 59) return null
    val total = hours * 60 + minutes
    return if (m.groupValues[1] == "-") -total else total
  }

  /**
   * DateTimeOriginal ("yyyy:MM:dd HH:mm:ss") plus optional SubSecTimeOriginal to the local
   * wall-clock time in epoch milliseconds *as if it were UTC*. Callers subtract the offset.
   */
  private fun wallClockMillis(raw: String?, subSec: String?): Long? {
    val s = raw?.trim() ?: return null
    val dt = try {
      LocalDateTime.parse(s, EXIF_DATE_TIME)
    } catch (e: DateTimeParseException) {
      return null
    }
    val millis = subSec?.trim()?.takeIf { it.isNotEmpty() && it.all(Char::isDigit) }
      ?.padEnd(3, '0')?.take(3)?.toLong() ?: 0L
    return dt.toInstant(ZoneOffset.UTC).toEpochMilli() + millis
  }

  /**
   * Capture time as UTC epoch milliseconds plus the offset it was recorded in (minutes east of UTC).
   *
   * Order of preference:
   * 1. DateTimeOriginal with OffsetTimeOriginal: exact.
   * 2. MediaStore DATE_TAKEN (already UTC). The offset is unknown (null).
   * 3. DateTimeOriginal interpreted in the device's current offset. This is a guess, and the
   *    offset stays null so the guess is not recorded as fact.
   */
  fun takenAt(
    dateTimeOriginal: String?,
    subSecTimeOriginal: String?,
    offsetTimeOriginal: String?,
    mediaStoreDateTakenMs: Long?,
    deviceOffsetMinutesAt: (wallClockMs: Long) -> Int,
  ): Pair<Long?, Int?> {
    val wall = wallClockMillis(dateTimeOriginal, subSecTimeOriginal)
    val offset = offsetMinutes(offsetTimeOriginal)
    if (wall != null && offset != null) return (wall - offset * 60_000L) to offset
    if (mediaStoreDateTakenMs != null && mediaStoreDateTakenMs > 0) return mediaStoreDateTakenMs to null
    if (wall != null) return (wall - deviceOffsetMinutesAt(wall) * 60_000L) to null
    return null to null
  }

  /** EXIF Orientation is 1..8; anything else is null. */
  fun orientation(raw: Int?): Int? = raw?.takeIf { it in 1..8 }

  /** Focal length in millimetres; non-positive or non-finite values are null. */
  fun focalLength(raw: Double?): Double? = raw?.takeIf { it.isFinite() && it > 0.0 }

  /** Make/Model strings: trims whitespace and NUL padding; blank becomes null. */
  fun text(raw: String?): String? = raw?.replace("\u0000", "")?.trim()?.takeIf { it.isNotEmpty() }

  /** Positive pixel dimension or null. EXIF/MediaStore report 0 for unknown. */
  fun dimension(raw: Int?): Int? = raw?.takeIf { it > 0 }
}
