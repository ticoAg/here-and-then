package expo.modules.mediaindex

import androidx.exifinterface.media.ExifInterface
import java.util.TimeZone

/** Builds the `ScannedPhoto` map of the JS contract from an opened ExifInterface. Shared by all scanners. */
object ExifRecord {
  /**
   * @param exif the opened EXIF, or null if the file could not be read (fields then stay null)
   * @param dateTakenMs a capture time known outside the file (MediaStore DATE_TAKEN), if any
   * @param widthHint/heightHint pixel size known outside the file, preferred over the EXIF tags
   * @param fingerprint change token of the original, or null
   */
  fun build(
    sourceKind: String,
    sourceId: String,
    exif: ExifInterface?,
    dateTakenMs: Long?,
    widthHint: Int?,
    heightHint: Int?,
    fingerprint: String?,
  ): Map<String, Any?> {
    val latLong = exif?.latLong
    val location = ExifParsing.location(latLong?.getOrNull(0), latLong?.getOrNull(1))
    val (takenAt, offsetMin) = ExifParsing.takenAt(
      dateTimeOriginal = exif?.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL),
      subSecTimeOriginal = exif?.getAttribute(ExifInterface.TAG_SUBSEC_TIME_ORIGINAL),
      offsetTimeOriginal = exif?.getAttribute(ExifInterface.TAG_OFFSET_TIME_ORIGINAL),
      mediaStoreDateTakenMs = dateTakenMs,
      deviceOffsetMinutesAt = { wallMs -> TimeZone.getDefault().getOffset(wallMs) / 60_000 },
    )
    return mapOf(
      "sourceKind" to sourceKind,
      "sourceId" to sourceId,
      "lat" to location?.first,
      "lng" to location?.second,
      "headingDeg" to ExifParsing.heading(exif?.getAttributeDouble(ExifInterface.TAG_GPS_IMG_DIRECTION, -1.0)),
      "takenAt" to takenAt,
      "takenOffsetMin" to offsetMin,
      "make" to ExifParsing.text(exif?.getAttribute(ExifInterface.TAG_MAKE)),
      "model" to ExifParsing.text(exif?.getAttribute(ExifInterface.TAG_MODEL)),
      "focalLengthMm" to ExifParsing.focalLength(exif?.getAttributeDouble(ExifInterface.TAG_FOCAL_LENGTH, 0.0)),
      "width" to (widthHint ?: ExifParsing.dimension(exif?.getAttributeInt(ExifInterface.TAG_IMAGE_WIDTH, 0))),
      "height" to (heightHint ?: ExifParsing.dimension(exif?.getAttributeInt(ExifInterface.TAG_IMAGE_LENGTH, 0))),
      "orientation" to ExifParsing.orientation(exif?.getAttributeInt(ExifInterface.TAG_ORIENTATION, 0)),
      "fingerprint" to fingerprint,
    )
  }
}
