package expo.modules.mediaindex

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.provider.MediaStore
import android.util.Size
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Thumbnails are cached as JPEG files in the app cache, which the system may clear. */
class Thumbnails(private val context: Context) {
  suspend fun uriFor(sourceId: String, maxSizePx: Int): String = withContext(Dispatchers.IO) {
    val (volume, id) = SourceId.parse(sourceId) ?: throw IllegalArgumentException("Invalid sourceId: $sourceId")
    val dir = File(context.cacheDir, "media-index-thumbs").apply { mkdirs() }
    val file = File(dir, "${volume}_${id}_$maxSizePx.jpg")
    if (!file.exists() || file.length() == 0L) {
      val uri = ContentUris.withAppendedId(MediaStore.Images.Media.getContentUri(volume), id)
      val bitmap = context.contentResolver.loadThumbnail(uri, Size(maxSizePx, maxSizePx), null)
      val tmp = File(dir, "${file.name}.tmp")
      tmp.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it) }
      bitmap.recycle()
      if (!tmp.renameTo(file)) throw java.io.IOException("Cannot write thumbnail ${file.name}")
    }
    "file://${file.absolutePath}"
  }
}
