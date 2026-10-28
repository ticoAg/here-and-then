package expo.modules.mediaindex

import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import androidx.exifinterface.media.ExifInterface
import java.util.TimeZone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

/** Read-only scan of MediaStore images. Never writes to MediaStore or to the files. */
class MediaScanner(private val context: Context) {
  data class Result(val nextCursor: String, val count: Int, val volumes: Int)

  private class Row(
    val id: Long,
    val volume: String,
    val dateTakenMs: Long?,
    val width: Int?,
    val height: Int?,
    val uri: Uri,
  )

  /**
   * Scans images in batches. With a cursor from an earlier scan, only items whose
   * GENERATION_MODIFIED is newer than the saved generation of their volume are returned
   * (new and changed items; MediaStore reports no deletions). Without a cursor, every item.
   * The returned cursor is captured before reading, so a change made during the scan is
   * seen again by the next incremental scan rather than lost.
   */
  suspend fun scan(
    cursor: String?,
    batchSize: Int,
    canReadLocation: Boolean,
    emit: suspend (List<Map<String, Any?>>) -> Unit,
  ): Result = withContext(Dispatchers.IO) {
    val previous = ScanCursor.decode(cursor)
    val volumes = MediaStore.getExternalVolumeNames(context)
    val generations = volumes.associateWith { MediaStore.getGeneration(context, it) }
    var count = 0

    for (volume in volumes) {
      val since = previous?.get(volume)
      val collection = MediaStore.Images.Media.getContentUri(volume)
      val query = Bundle().apply {
        if (since != null) {
          putString(ContentResolver.QUERY_ARG_SQL_SELECTION, "${MediaStore.MediaColumns.GENERATION_MODIFIED} > ?")
          putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, arrayOf(since.toString()))
        }
        putString(ContentResolver.QUERY_ARG_SQL_SORT_ORDER, "${MediaStore.MediaColumns._ID} ASC")
      }
      val c = context.contentResolver.query(collection, PROJECTION, query, null) ?: continue
      c.use {
        val rows = ArrayList<Row>(batchSize)
        while (it.moveToNext()) {
          rows += readRow(it, volume, collection)
          if (rows.size >= batchSize) {
            emit(readExifBatch(rows, canReadLocation))
            count += rows.size
            rows.clear()
          }
        }
        if (rows.isNotEmpty()) {
          emit(readExifBatch(rows, canReadLocation))
          count += rows.size
        }
      }
    }
    Result(ScanCursor.encode(generations), count, volumes.size)
  }

  private fun readRow(c: Cursor, volume: String, collection: Uri): Row {
    val id = c.getLong(c.getColumnIndexOrThrow(MediaStore.MediaColumns._ID))
    val dateTaken = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_TAKEN).let { if (c.isNull(it)) null else c.getLong(it) }
    return Row(
      id = id,
      volume = volume,
      dateTakenMs = dateTaken,
      width = ExifParsing.dimension(c.getInt(c.getColumnIndexOrThrow(MediaStore.MediaColumns.WIDTH))),
      height = ExifParsing.dimension(c.getInt(c.getColumnIndexOrThrow(MediaStore.MediaColumns.HEIGHT))),
      uri = ContentUris.withAppendedId(collection, id),
    )
  }

  private suspend fun readExifBatch(rows: List<Row>, canReadLocation: Boolean): List<Map<String, Any?>> =
    coroutineScope {
      val gate = Semaphore(EXIF_PARALLELISM)
      rows.map { row -> async { gate.withPermit { toRecord(row, canReadLocation) } } }.awaitAll()
    }

  private fun toRecord(row: Row, canReadLocation: Boolean): Map<String, Any?> {
    val exif = openExif(row.uri, canReadLocation)
    val latLong = exif?.latLong
    val location = ExifParsing.location(latLong?.getOrNull(0), latLong?.getOrNull(1))
    val (takenAt, offsetMin) = ExifParsing.takenAt(
      dateTimeOriginal = exif?.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL),
      subSecTimeOriginal = exif?.getAttribute(ExifInterface.TAG_SUBSEC_TIME_ORIGINAL),
      offsetTimeOriginal = exif?.getAttribute(ExifInterface.TAG_OFFSET_TIME_ORIGINAL),
      mediaStoreDateTakenMs = row.dateTakenMs,
      deviceOffsetMinutesAt = { wallMs -> TimeZone.getDefault().getOffset(wallMs) / 60_000 },
    )
    return mapOf(
      "sourceKind" to "mediastore",
      "sourceId" to SourceId.format(row.volume, row.id),
      "lat" to location?.first,
      "lng" to location?.second,
      "headingDeg" to ExifParsing.heading(exif?.getAttributeDouble(ExifInterface.TAG_GPS_IMG_DIRECTION, -1.0)),
      "takenAt" to takenAt,
      "takenOffsetMin" to offsetMin,
      "make" to ExifParsing.text(exif?.getAttribute(ExifInterface.TAG_MAKE)),
      "model" to ExifParsing.text(exif?.getAttribute(ExifInterface.TAG_MODEL)),
      "focalLengthMm" to ExifParsing.focalLength(exif?.getAttributeDouble(ExifInterface.TAG_FOCAL_LENGTH, 0.0)),
      "width" to (row.width ?: ExifParsing.dimension(exif?.getAttributeInt(ExifInterface.TAG_IMAGE_WIDTH, 0))),
      "height" to (row.height ?: ExifParsing.dimension(exif?.getAttributeInt(ExifInterface.TAG_IMAGE_LENGTH, 0))),
      "orientation" to ExifParsing.orientation(exif?.getAttributeInt(ExifInterface.TAG_ORIENTATION, 0)),
    )
  }

  /**
   * Opens EXIF through a setRequireOriginal URI so the GPS tags are not redacted. That needs
   * ACCESS_MEDIA_LOCATION; without it, or when the system refuses, fall back to the redacted
   * stream (GPS comes back empty, everything else still works). Returns null if unreadable.
   */
  private fun openExif(uri: Uri, canReadLocation: Boolean): ExifInterface? {
    if (canReadLocation) {
      try {
        val original = MediaStore.setRequireOriginal(uri)
        context.contentResolver.openInputStream(original)?.use { return ExifInterface(it) }
      } catch (e: Exception) {
        // SecurityException, UnsupportedOperationException, IOException: fall through.
      }
    }
    return try {
      context.contentResolver.openInputStream(uri)?.use { ExifInterface(it) }
    } catch (e: Exception) {
      null
    }
  }

  companion object {
    private const val EXIF_PARALLELISM = 6
    private val PROJECTION = arrayOf(
      MediaStore.MediaColumns._ID,
      MediaStore.MediaColumns.DATE_TAKEN,
      MediaStore.MediaColumns.WIDTH,
      MediaStore.MediaColumns.HEIGHT,
    )
  }
}
