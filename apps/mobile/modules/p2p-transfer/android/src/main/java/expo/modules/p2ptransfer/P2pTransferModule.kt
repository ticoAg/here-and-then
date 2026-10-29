package expo.modules.p2ptransfer

import android.content.Context
import android.net.Uri
import android.os.Build
import android.view.WindowManager
import expo.modules.interfaces.permissions.PermissionsResponse
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * A failure with a P2P error code (docs/tech-stack.md 7.5). The JS code is `ERR_P2P_` plus the
 * code in upper case, e.g. `peer_not_found` becomes `ERR_P2P_PEER_NOT_FOUND`.
 */
class P2pException(p2pCode: String, message: String) :
  CodedException("ERR_P2P_" + p2pCode.uppercase(Locale.ROOT), message, null)

/**
 * JS surface of the P2P transfer module (`modules/p2p-transfer/src/P2pTransfer.types.ts`). It only
 * translates: the protocol lives in [SenderSession] / [ReceiverSession], the phone's radios in
 * [SenderRuntime] / [ReceiverRuntime]. Every blocking call runs on `Dispatchers.IO`, never on the
 * JS thread; events go out as `sendEvent("onEvent", map)` with the `type` field of `P2pEvent`.
 */
class P2pTransferModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val networks: WifiNetworks by lazy { WifiNetworks(context) }
  private val lock = Any()
  private var sender: SenderRuntime? = null
  private var receiver: ReceiverRuntime? = null

  private fun emit(event: Map<String, Any?>) {
    sendEvent("onEvent", JsValues.of(event))
  }

  private fun senderRuntime(): SenderRuntime = synchronized(lock) {
    sender ?: SenderRuntime(context, networks, ::emit, { appContext.currentActivity }, onFinished = {}).also { sender = it }
  }

  private fun receiverRuntime(): ReceiverRuntime = synchronized(lock) {
    receiver ?: ReceiverRuntime(context, networks, ::emit, { appContext.currentActivity }).also { receiver = it }
  }

  /** Runs `block` off the JS thread and turns a [P2pError] into the module's coded rejection. */
  private suspend fun <T> io(block: () -> T): T = withContext(Dispatchers.IO) {
    try {
      block()
    } catch (e: P2pError) {
      throw P2pException(e.code, e.message ?: e.code)
    } catch (e: SecurityException) {
      throw P2pException("permission_denied", e.message ?: "permission denied")
    }
  }

  /**
   * `granted` when what the calls need on this path is granted (the coarse location permission is
   * only asked for alongside the fine one); `missing` names what is not.
   */
  private fun permissionResult(result: Map<String, PermissionsResponse>, required: List<String>): Map<String, Any?> {
    val missing = required.filter { result[it]?.status != PermissionsStatus.GRANTED }
    return mapOf(
      "granted" to missing.isEmpty(),
      "missing" to missing.map(NetworkRules::permissionName),
      "canAskAgain" to missing.all { result[it]?.canAskAgain ?: true },
    )
  }

  /** The permission state for a role on a network path (`hotspot` or `lan`); the LAN path needs none. */
  private fun permissionStatus(role: String, path: String, ask: Boolean, promise: Promise) {
    if (role != "sender" && role != "receiver") throw P2pException("invalid_payload", "Unknown role $role")
    if (path != "hotspot" && path != "lan") throw P2pException("invalid_payload", "Unknown path $path")
    val sdk = Build.VERSION.SDK_INT
    val toAsk = NetworkRules.permissionsToAsk(sdk, path)
    val required = NetworkRules.permissionsRequired(sdk, path)
    if (toAsk.isEmpty()) {
      promise.resolve(permissionResult(emptyMap(), required))
      return
    }
    val permissions = appContext.permissions ?: throw Exceptions.PermissionsModuleNotFound()
    val listener = { result: Map<String, PermissionsResponse> -> promise.resolve(permissionResult(result, required)) }
    if (ask) permissions.askForPermissions(listener, *toAsk.toTypedArray()) else permissions.getPermissions(listener, *toAsk.toTypedArray())
  }

  /** The app's received photos: a file or folder inside `files/p2p/`, as a canonical path; anything else is refused. */
  private fun receivedPath(uri: String): File {
    val file = appPath(uri)
    val root = File(context.filesDir, "p2p").canonicalPath + File.separator
    if (!file.path.startsWith(root)) throw P2pError("invalid_payload", "The path is not a received photo")
    return file
  }

  private var secureActivity: android.app.Activity? = null

  /** `FLAG_SECURE` on the current window: no screenshot, no recents thumbnail, no screen recording of the QR code. */
  private fun setScreenSecure(secure: Boolean) {
    val activity = (if (secure) appContext.currentActivity else secureActivity) ?: return
    secureActivity = if (secure) activity else null
    activity.runOnUiThread {
      if (secure) activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE) else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
  }

  /** A `file://` URI of a file or folder inside the app's own storage, as a path; anything else is refused. */
  private fun appPath(uri: String): File {
    val parsed = Uri.parse(uri)
    if (parsed.scheme != "file" || parsed.path.isNullOrEmpty()) throw P2pError("invalid_payload", "Expected a file:// URI")
    val file = File(parsed.path!!).canonicalFile
    val roots = listOfNotNull(context.filesDir, context.cacheDir, context.getExternalFilesDir(null)).map { it.canonicalPath + File.separator }
    if (roots.none { (file.path + File.separator).startsWith(it) }) throw P2pError("invalid_payload", "The path is outside the app's storage")
    return file
  }

  override fun definition() = ModuleDefinition {
    Name("P2pTransfer")

    // One stream for everything (state, joinRequest, joinPhase, peer, progress, fileReceived,
    // fileFailed, error, ended); see `P2pEvent`.
    Events("onEvent")

    // The app treats the module as absent while this is false.
    Function("isImplemented") { -> true }

    OnDestroy {
      synchronized(lock) {
        sender?.end()
        receiver?.shutdown()
        setScreenSecure(false)
        sender = null
        receiver = null
      }
    }

    AsyncFunction("getCapabilities") { ->
      val hardware = networks.hasWifiHardware()
      mapOf(
        "apiLevel" to Build.VERSION.SDK_INT,
        "hotspot" to hardware,
        "lan" to hardware,
        "wifiEnabled" to networks.isWifiEnabled(),
        "wifiConnected" to networks.isWifiConnected(),
        "locationEnabled" to networks.isLocationEnabled(),
        "deviceName" to Build.MODEL,
      )
    }

    AsyncFunction("getPermissionStatus") { role: String, path: String, promise: Promise -> permissionStatus(role, path, false, promise) }

    AsyncFunction("requestPermissions") { role: String, path: String, promise: Promise -> permissionStatus(role, path, true, promise) }

    AsyncFunction("setScreenSecure") { secure: Boolean -> setScreenSecure(secure) }

    // ---- sender ----

    AsyncFunction("startSession") Coroutine { options: Map<String, Any?> ->
      io {
        val mode = JsonFields.string(options, "mode") ?: "auto"
        if (mode != "hotspot" && mode != "lan" && mode != "auto") throw P2pError("invalid_payload", "Unknown mode $mode")
        val name = P2p.sanitizeName(JsonFields.string(options, "senderName").orEmpty()).ifEmpty { P2p.sanitizeName(Build.MODEL ?: "").ifEmpty { "Phone" } }
        val idle = JsonFields.long(options, "idleTimeoutMs")?.takeIf { it in 10_000..(4 * 60 * 60_000L) }
        JsValues.of(senderRuntime().start(name, mode, idle))
      }
    }

    AsyncFunction("setManifest") Coroutine { request: Map<String, Any?> ->
      io {
        val quality = JsonFields.string(request, "quality") ?: throw P2pError("invalid_payload", "quality is required")
        val items = JsonFields.list(request, "items") ?: throw P2pError("invalid_payload", "items is required")
        @Suppress("UNCHECKED_CAST")
        val maps = items.map { (it as? Map<String, Any?>) ?: throw P2pError("invalid_payload", "Malformed item") }
        senderRuntime().setManifest(quality, maps)
      }
    }

    AsyncFunction("approveJoin") Coroutine { requestId: String, allow: Boolean ->
      io { senderRuntime().approveJoin(requestId, allow) }
    }

    AsyncFunction("endSession") Coroutine { ->
      io { synchronized(lock) { sender }?.end() }
    }

    // ---- receiver ----

    AsyncFunction("joinWithQr") Coroutine { payload: String ->
      io { JsValues.of(receiverRuntime().joinWithQr(payload)) }
    }

    AsyncFunction("joinWithCode") Coroutine { code: String ->
      io { JsValues.of(receiverRuntime().joinWithCode(code)) }
    }

    AsyncFunction("download") Coroutine { destDir: String, options: Map<String, Any?> ->
      io {
        val dir = receivedPath(destDir)
        val skip = JsonFields.list(options, "skipItemIds").orEmpty().filterIsInstance<String>().filter(P2p::isItemId).toSet()
        JsValues.of(receiverRuntime().download(dir, skip))
      }
    }

    AsyncFunction("cancel") Coroutine { ->
      io { synchronized(lock) { receiver }?.cancel() }
    }

    AsyncFunction("saveToLibrary") Coroutine { uri: String, displayName: String, mime: String ->
      io {
        // Only a photo this module received: JavaScript cannot point it at the database or any other private file.
        val file = receivedPath(uri)
        if (!file.isFile) throw P2pError("not_found", "No such file")
        val type = mime.lowercase()
        if (!P2p.MIME.matches(type)) throw P2pError("invalid_payload", "Not an image type")
        val header = file.inputStream().use { input -> ByteArray(32).let { it.copyOf(input.readUpTo(it, it.size)) } }
        if (!ImageRules.headerMatchesMime(header, type)) throw P2pError("invalid_payload", "The file is not the image its type says")
        mapOf("uri" to LibrarySaver(context).save(file, displayName, type))
      }
    }
  }
}

/** The bridge converts `Double` and `Int` but not every `Long`: numbers leave as `Double` or `Int`. */
object JsValues {
  fun of(map: Map<String, Any?>): Map<String, Any?> = map.mapValues { (_, v) -> convert(v) }

  @Suppress("UNCHECKED_CAST")
  private fun convert(value: Any?): Any? = when (value) {
    is Long -> if (value in Int.MIN_VALUE..Int.MAX_VALUE) value.toInt() else value.toDouble()
    is Float -> value.toDouble()
    is Map<*, *> -> of(value as Map<String, Any?>)
    is Iterable<*> -> value.map { convert(it) }
    else -> value
  }
}
