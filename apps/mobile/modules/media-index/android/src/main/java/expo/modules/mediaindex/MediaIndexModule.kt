package expo.modules.mediaindex

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.atomic.AtomicBoolean

class MediaIndexModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val prefs
    get() = context.getSharedPreferences("media-index", Context.MODE_PRIVATE)

  private val scanning = AtomicBoolean(false)

  private fun permissionResult(): Map<String, Any?> {
    val granted = (PermissionLogic.permissionsToRequest(Build.VERSION.SDK_INT) + PermissionLogic.READ_MEDIA_VISUAL_USER_SELECTED)
      .filter { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
      .toSet()
    return mapOf(
      "state" to PermissionLogic.state(Build.VERSION.SDK_INT, granted, prefs.getBoolean("requested", false)),
      "canReadLocation" to PermissionLogic.canReadLocation(granted),
    )
  }

  override fun definition() = ModuleDefinition {
    Name("MediaIndex")

    Events("onBatch")

    AsyncFunction("getPermission") { -> permissionResult() }

    AsyncFunction("requestPermission") { promise: Promise ->
      val permissions = appContext.permissions ?: throw Exceptions.PermissionsModuleNotFound()
      prefs.edit().putBoolean("requested", true).apply()
      permissions.askForPermissions(
        { promise.resolve(permissionResult()) },
        *PermissionLogic.permissionsToRequest(Build.VERSION.SDK_INT).toTypedArray(),
      )
    }

    // Emits `onBatch` events of up to batchSize photos, then resolves with the next cursor.
    AsyncFunction("scan") Coroutine { scanId: String, cursor: String?, batchSize: Int ->
      if (!scanning.compareAndSet(false, true)) {
        throw IllegalStateException("A scan is already running")
      }
      try {
        val permission = permissionResult()
        if (permission["state"] == "denied" || permission["state"] == "notDetermined") {
          throw SecurityException("Photo library permission is ${permission["state"]}")
        }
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

    AsyncFunction("getThumbnailUri") Coroutine { sourceId: String, maxSizePx: Int ->
      Thumbnails(context).uriFor(sourceId, maxSizePx.coerceIn(16, 1024))
    }
  }
}
