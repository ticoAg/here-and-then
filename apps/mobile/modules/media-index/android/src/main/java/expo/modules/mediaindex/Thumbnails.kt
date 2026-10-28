package expo.modules.mediaindex

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.util.Size
import java.io.File
import java.io.FileNotFoundException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Thumbnails are cached as JPEG files in the app cache, which the system may clear. */
class Thumbnails(private val context: Context) {
  suspend fun uriFor(sourceKind: String, sourceId: String, maxSizePx: Int): String = withContext(Dispatchers.IO) {
    val dir = File(context.cacheDir, "media-index-thumbs").apply { mkdirs() }
    val file = File(dir, ThumbnailNames.fileName(sourceKind, sourceId, maxSizePx))
    if (!file.exists() || file.length() == 0L) {
      val bitmap = when (sourceKind) {
        "mediastore" -> loadMediaStore(sourceId, maxSizePx)
        "folder" -> loadFolderDocument(sourceId, maxSizePx)
        else -> throw IllegalArgumentException("Unsupported sourceKind: $sourceKind")
      }
      val tmp = File(dir, "${file.name}.tmp")
      tmp.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it) }
      bitmap.recycle()
      if (!tmp.renameTo(file)) throw java.io.IOException("Cannot write thumbnail ${file.name}")
    }
    "file://${file.absolutePath}"
  }

  private fun loadMediaStore(sourceId: String, maxSizePx: Int): Bitmap {
    val (volume, id) = SourceId.parse(sourceId) ?: throw IllegalArgumentException("Invalid sourceId: $sourceId")
    val uri = ContentUris.withAppendedId(MediaStore.Images.Media.getContentUri(volume), id)
    return context.contentResolver.loadThumbnail(uri, Size(maxSizePx, maxSizePx), null)
  }

  /**
   * A folder photo is addressed by document id only, so the grant it belongs to is found by
   * trying the persisted trees of the same provider until one of them can read it.
   */
  private fun loadFolderDocument(sourceId: String, maxSizePx: Int): Bitmap {
    val (authority, documentId) = FolderSourceId.parse(sourceId)
      ?: throw IllegalArgumentException("Invalid sourceId: $sourceId")
    var failure: Exception? = null
    for (tree in FolderGrants(context).persistedTrees().filter { it.authority == authority }) {
      try {
        val document: Uri = DocumentsContract.buildDocumentUriUsingTree(tree, documentId)
        return context.contentResolver.loadThumbnail(document, Size(maxSizePx, maxSizePx), null)
      } catch (e: Exception) {
        failure = e // SecurityException when this tree does not contain the document, or unreadable file
      }
    }
    throw failure ?: FileNotFoundException("No folder grant covers $sourceId")
  }
}
