package expo.modules.mediaindex

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import androidx.exifinterface.media.ExifInterface
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

/** The folder can no longer be read: the grant was revoked or the folder was moved, renamed or deleted. */
class FolderAccessException(message: String, cause: Throwable? = null) :
  expo.modules.kotlin.exception.CodedException(message, cause)

/**
 * Read-only walk of a SAF tree. Reads EXIF through the document stream (SAF does not redact
 * GPS) and never writes anything. Files whose fingerprint matches the caller's `known` map are
 * not read again; their ids are still reported so the app can detect deletions.
 */
class FolderScanner(private val context: Context) {
  /** `seenIds` is every image found, including the skipped ones. */
  data class Result(val count: Int, val skipped: Int, val seenIds: List<String>)

  private class Entry(val sourceId: String, val uri: Uri, val fingerprint: String?)

  suspend fun scan(
    treeUri: Uri,
    known: Map<String, String>,
    batchSize: Int,
    emit: suspend (List<Map<String, Any?>>) -> Unit,
  ): Result = withContext(Dispatchers.IO) {
    val authority = treeUri.authority ?: throw FolderAccessException("Not a folder grant: $treeUri")
    val resolver = context.contentResolver
    val pending = ArrayList<Entry>(batchSize)
    val seen = ArrayList<String>()
    var count = 0
    var skipped = 0

    try {
      // A stack of directories still to visit (an ArrayList: ArrayDeque.removeLast clashes with JDK 21).
      val directories = arrayListOf(DocumentsContract.getTreeDocumentId(treeUri))
      while (directories.isNotEmpty()) {
        val parentId = directories.removeAt(directories.lastIndex)
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentId)
        val cursor = resolver.query(children, CHILD_PROJECTION, null, null, null)
          ?: throw FolderAccessException("Cannot list $parentId")
        cursor.use {
          while (it.moveToNext()) {
            val documentId = it.getString(0) ?: continue
            val name = it.getString(1)
            val mime = it.getString(2)
            if (FolderFilter.isHidden(name)) continue
            if (FolderFilter.isDirectory(mime)) {
              directories.add(documentId)
              continue
            }
            if (!FolderFilter.isImage(mime)) continue

            val sourceId = FolderSourceId.format(authority, documentId)
            seen += sourceId
            val size = if (it.isNull(3)) null else it.getLong(3)
            val modified = if (it.isNull(4)) null else it.getLong(4)
            val fingerprint = FolderFingerprint.of(size, modified)
            if (FolderFingerprint.unchanged(known[sourceId], fingerprint)) {
              skipped++
              continue
            }
            pending += Entry(sourceId, DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId), fingerprint)
            if (pending.size >= batchSize) {
              emit(readBatch(pending))
              count += pending.size
              pending.clear()
            }
          }
        }
      }
      if (pending.isNotEmpty()) {
        emit(readBatch(pending))
        count += pending.size
        pending.clear()
      }
    } catch (e: SecurityException) {
      throw FolderAccessException("Folder access was revoked", e)
    } catch (e: java.io.FileNotFoundException) {
      throw FolderAccessException("Folder is gone", e)
    } catch (e: IllegalArgumentException) {
      // Providers throw this for a tree they no longer know ("Failed to find configured root").
      throw FolderAccessException("Folder is not available", e)
    }
    Result(count, skipped, seen)
  }

  private suspend fun readBatch(entries: List<Entry>): List<Map<String, Any?>> = coroutineScope {
    val gate = Semaphore(EXIF_PARALLELISM)
    // The list is reused by the caller, so work on a copy.
    entries.toList().map { entry -> async { gate.withPermit { toRecord(entry) } } }.awaitAll()
  }

  private fun toRecord(entry: Entry): Map<String, Any?> =
    ExifRecord.build(
      sourceKind = "folder",
      sourceId = entry.sourceId,
      exif = openExif(entry.uri),
      dateTakenMs = null, // a file's modification time is not a capture time
      widthHint = null,
      heightHint = null,
      fingerprint = entry.fingerprint,
    )

  private fun openExif(uri: Uri): ExifInterface? =
    try {
      context.contentResolver.openInputStream(uri)?.use { ExifInterface(it) }
    } catch (e: IOException) {
      null
    } catch (e: RuntimeException) {
      null // unreadable or unsupported file: index it without metadata
    }

  companion object {
    private const val EXIF_PARALLELISM = 6
    private val CHILD_PROJECTION = arrayOf(
      DocumentsContract.Document.COLUMN_DOCUMENT_ID,
      DocumentsContract.Document.COLUMN_DISPLAY_NAME,
      DocumentsContract.Document.COLUMN_MIME_TYPE,
      DocumentsContract.Document.COLUMN_SIZE,
      DocumentsContract.Document.COLUMN_LAST_MODIFIED,
    )
  }
}
