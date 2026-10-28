package expo.modules.mediaindex

import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class MediaIndexModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val prefs
    get() = context.getSharedPreferences("media-index", Context.MODE_PRIVATE)

  private val scanning = AtomicBoolean(false)

  private lateinit var pickFolderLauncher: AppContextActivityResultLauncher<PickFolderRequest, Uri?>

  private fun permissionResult(): Map<String, Any?> {
    val granted = (PermissionLogic.permissionsToRequest(Build.VERSION.SDK_INT) + PermissionLogic.READ_MEDIA_VISUAL_USER_SELECTED)
      .filter { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
      .toSet()
    return mapOf(
      "state" to PermissionLogic.state(Build.VERSION.SDK_INT, granted, prefs.getBoolean("requested", false)),
      "canReadLocation" to PermissionLogic.canReadLocation(granted),
    )
  }

  /**
   * Shows the system permission dialog. On Android 14+ with partial access, asking again for
   * READ_MEDIA_VISUAL_USER_SELECTED together with READ_MEDIA_IMAGES brings up the photo picker so
   * the user can change the selection; that is how "re-select photos" works.
   */
  private fun askForPermissions(promise: Promise) {
    val permissions = appContext.permissions ?: throw Exceptions.PermissionsModuleNotFound()
    prefs.edit().putBoolean("requested", true).apply()
    permissions.askForPermissions(
      { promise.resolve(permissionResult()) },
      *PermissionLogic.permissionsToRequest(Build.VERSION.SDK_INT).toTypedArray(),
    )
  }

  private fun requireLibraryPermission(): Map<String, Any?> {
    val permission = permissionResult()
    if (permission["state"] == "denied" || permission["state"] == "notDetermined") {
      throw SecurityException("Photo library permission is ${permission["state"]}")
    }
    return permission
  }

  override fun definition() = ModuleDefinition {
    Name("MediaIndex")

    Events("onBatch")

    RegisterActivityContracts {
      pickFolderLauncher = registerForActivityResult(PickFolderContract())
    }

    AsyncFunction("getPermission") { -> permissionResult() }

    AsyncFunction("requestPermission") { promise: Promise -> askForPermissions(promise) }

    AsyncFunction("reselectLimitedPhotos") { promise: Promise -> askForPermissions(promise) }

    // Emits `onBatch` events of up to batchSize photos, then resolves with the next cursor.
    AsyncFunction("scan") Coroutine { scanId: String, cursor: String?, batchSize: Int ->
      if (!scanning.compareAndSet(false, true)) {
        throw IllegalStateException("A scan is already running")
      }
      try {
        val permission = requireLibraryPermission()
        val startedAt = System.nanoTime()
        val result = MediaScanner(context).scan(
          cursor = cursor,
          batchSize = batchSize.coerceIn(1, 2000),
          canReadLocation = permission["canReadLocation"] == true,
        ) { photos ->
          sendEvent("onBatch", mapOf("scanId" to scanId, "photos" to photos))
        }
        mapOf(
          "nextCursor" to result.nextCursor,
          "count" to result.count,
          "nativeElapsedMs" to (System.nanoTime() - startedAt) / 1_000_000,
        )
      } finally {
        scanning.set(false)
      }
    }

    // Every MediaStore image id the app can currently see. Used to detect deleted photos.
    AsyncFunction("listIds") Coroutine { ->
      requireLibraryPermission()
      MediaScanner(context).listIds()
    }

    // Shows the system folder picker. Resolves with the folder, or null if the user cancelled.
    AsyncFunction("pickFolder") Coroutine { initialFolderRef: String? ->
      val picked = withContext(Dispatchers.Main) {
        pickFolderLauncher.launch(PickFolderRequest(initialFolderRef))
      }
      if (picked == null) {
        null
      } else {
        val grants = FolderGrants(context)
        grants.persist(picked)
        grants.describe(picked)
      }
    }

    AsyncFunction("listPersistedFolders") { ->
      val grants = FolderGrants(context)
      grants.persistedTrees().map { grants.describe(it) }
    }

    AsyncFunction("hasFolderAccess") Coroutine { folderRef: String ->
      withContext(Dispatchers.IO) { FolderGrants(context).hasAccess(Uri.parse(folderRef)) }
    }

    AsyncFunction("releaseFolder") { folderRef: String ->
      FolderGrants(context).release(Uri.parse(folderRef))
    }

    // Walks a folder tree and emits `onBatch` like `scan`. `known` maps sourceId to fingerprint
    // for files whose EXIF need not be read again. Resolves with the ids of all images found.
    AsyncFunction("scanFolder") Coroutine { scanId: String, folderRef: String, known: Map<String, String>, batchSize: Int ->
      if (!scanning.compareAndSet(false, true)) {
        throw IllegalStateException("A scan is already running")
      }
      try {
        val startedAt = System.nanoTime()
        val result = FolderScanner(context).scan(
          treeUri = Uri.parse(folderRef),
          known = known,
          batchSize = batchSize.coerceIn(1, 2000),
        ) { photos ->
          sendEvent("onBatch", mapOf("scanId" to scanId, "photos" to photos))
        }
        mapOf(
          "count" to result.count,
          "skipped" to result.skipped,
          "seenIds" to result.seenIds,
          "nativeElapsedMs" to (System.nanoTime() - startedAt) / 1_000_000,
        )
      } finally {
        scanning.set(false)
      }
    }

    AsyncFunction("getThumbnailUri") Coroutine { sourceKind: String, sourceId: String, maxSizePx: Int ->
      Thumbnails(context).uriFor(sourceKind, sourceId, maxSizePx.coerceIn(16, 1024))
    }
  }
}
