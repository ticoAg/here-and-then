package expo.modules.p2ptransfer

import kotlin.math.abs
import kotlin.math.roundToLong

/** The platform-free decisions of the image pipeline (docs/tech-stack.md 7.5, "图片处理"). */
object ImageRules {
  /** GPS tags of the Exif spec (the names `androidx.exifinterface` uses). */
  val GPS_TAGS = listOf(
    "GPSVersionID", "GPSLatitudeRef", "GPSLatitude", "GPSLongitudeRef", "GPSLongitude",
    "GPSAltitudeRef", "GPSAltitude", "GPSTimeStamp", "GPSSatellites", "GPSStatus",
    "GPSMeasureMode", "GPSDOP", "GPSSpeedRef", "GPSSpeed", "GPSTrackRef", "GPSTrack",
    "GPSImgDirectionRef", "GPSImgDirection", "GPSMapDatum", "GPSDestLatitudeRef", "GPSDestLatitude",
    "GPSDestLongitudeRef", "GPSDestLongitude", "GPSDestBearingRef", "GPSDestBearing",
    "GPSDestDistanceRef", "GPSDestDistance", "GPSProcessingMethod", "GPSAreaInformation",
    "GPSDateStamp", "GPSDifferential", "GPSHPositioningError",
  )

  /**
   * Formats ExifInterface can rewrite in place, XMP included; anything else (HEIC, AVIF, WebP) is
   * re-encoded as JPEG when its EXIF must change.
   */
  val EXIF_WRITABLE_MIMES = setOf("image/jpeg", "image/png")

  /** Orientations 5 to 8 swap width and height. */
  fun swapsAxes(orientation: Int): Boolean = orientation in 5..8

  fun displayedSize(width: Int, height: Int, orientation: Int): Pair<Int, Int> =
    if (swapsAxes(orientation)) height to width else width to height

  /** Whether a long edge asks for a resize (`long2048` never enlarges). */
  fun needsResize(quality: String, width: Int, height: Int): Boolean =
    quality == "long2048" && maxOf(width, height) > P2p.LONG_EDGE_PX

  /**
   * The power-of-two `inSampleSize` that leaves the decoded long edge at least `target` pixels
   * (so the final scale is a reduction) and less than twice that: a 48 MP photo decodes at 12 MP.
   */
  fun sampleSize(width: Int, height: Int, target: Int = P2p.LONG_EDGE_PX): Int {
    val long = maxOf(width, height)
    var sample = 1
    while (long / (sample * 2) >= target) sample *= 2
    return sample
  }

  /** The scale from the decoded long edge to the target long edge. */
  fun scaleFor(decodedWidth: Int, decodedHeight: Int, target: Int = P2p.LONG_EDGE_PX): Float =
    minOf(1f, target.toFloat() / maxOf(decodedWidth, decodedHeight))

  /** Degrees of a heading as the EXIF rational `GPSImgDirection` holds it: hundredths of a degree. */
  fun headingRational(heading: Double): String = "${(heading * 100).roundToLong()}/100"

  /**
   * Whether a file's tags already say what `strip` / `write` asks for, so the original can be sent
   * as it is. `hasHiddenMetadata` is any XMP, IPTC / Photoshop segment or PNG text chunk: they can
   * repeat or contradict the position (and name the place), so they never travel.
   */
  fun exifNeedsChange(
    mode: String,
    hasGpsTags: Boolean,
    hasHiddenMetadata: Boolean,
    currentLat: Double?,
    currentLng: Double?,
    currentHeading: Double?,
    wantLat: Double?,
    wantLng: Double?,
    wantHeading: Double?,
  ): Boolean {
    if (mode == "strip") return hasGpsTags || hasHiddenMetadata
    if (hasHiddenMetadata) return true
    val wantsPosition = wantLat != null && wantLng != null
    if (!wantsPosition && wantHeading == null) return hasGpsTags
    if (wantsPosition) {
      if (currentLat == null || currentLng == null) return true
      if (abs(currentLat - wantLat!!) > 1e-6 || abs(currentLng - wantLng!!) > 1e-6) return true
    } else if (currentLat != null || currentLng != null) {
      return true
    }
    if (wantHeading == null) return currentHeading != null
    return currentHeading == null || abs(currentHeading - wantHeading) > 0.01
  }
}
