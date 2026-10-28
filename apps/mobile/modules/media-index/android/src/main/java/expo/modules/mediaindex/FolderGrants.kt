package expo.modules.mediaindex

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import expo.modules.kotlin.activityresult.AppContextActivityResultContract
import java.io.Serializable

/** Input of the folder picker: the folder to open it at, if any (a previously granted tree URI). */
data class PickFolderRequest(val initialFolderRef: String?) : Serializable

/** Shows the system folder picker (ACTION_OPEN_DOCUMENT_TREE). Returns the tree URI, or null if cancelled. */
class PickFolderContract : AppContextActivityResultContract<PickFolderRequest, Uri?> {
  override fun createIntent(context: Context, input: PickFolderRequest): Intent {
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
      Intent.FLAG_GRANT_READ_URI_PERMISSION or
        Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
        Intent.FLAG_GRANT_PREFIX_URI_PERMISSION,
    )
    input.initialFolderRef?.let { ref ->
      try {
        intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, Uri.parse(ref))
      } catch (e: RuntimeException) {
        // A hint only; ignore a malformed one.
      }
    }
    return intent
  }

  override fun parseResult(input: PickFolderRequest, resultCode: Int, intent: Intent?): Uri? =
    if (resultCode == Activity.RESULT_OK) intent?.data else null
}

/** Persisted read grants of folders (SAF trees). The app never asks for write access. */
class FolderGrants(private val context: Context) {
  private val resolver get() = context.contentResolver

  /** Keeps the grant across app restarts. Throws SecurityException if the URI cannot be persisted. */
  fun persist(treeUri: Uri) {
    resolver.takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
  }

  fun release(treeUri: Uri) {
    try {
      resolver.releasePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
    } catch (e: SecurityException) {
      // Already gone.
    }
  }

  fun persistedTrees(): List<Uri> =
    resolver.persistedUriPermissions
      .filter { it.isReadPermission && DocumentsContract.isTreeUri(it.uri) }
      .map { it.uri }

  /** The grant is still held and the folder's root can still be read (not moved, renamed or deleted). */
  fun hasAccess(treeUri: Uri): Boolean {
    if (treeUri !in persistedTrees()) return false
    return try {
      val root = DocumentsContract.buildDocumentUriUsingTree(treeUri, DocumentsContract.getTreeDocumentId(treeUri))
      resolver.query(root, arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID), null, null, null)
        ?.use { it.moveToFirst() } ?: false
    } catch (e: Exception) {
      false
    }
  }

  /** Display values of a tree: name from the provider if it has one, path from the document id. */
  fun describe(treeUri: Uri): Map<String, Any?> {
    val treeDocumentId = DocumentsContract.getTreeDocumentId(treeUri)
    val displayName = try {
      val root = DocumentsContract.buildDocumentUriUsingTree(treeUri, treeDocumentId)
      resolver.query(root, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)
        ?.use { if (it.moveToFirst()) it.getString(0) else null }
    } catch (e: Exception) {
      null
    }
    return mapOf(
      "folderRef" to treeUri.toString(),
      "name" to FolderPaths.name(treeDocumentId, displayName),
      "path" to FolderPaths.path(treeDocumentId),
    )
  }
}
