package expo.modules.p2ptransfer

import android.content.Context
import android.net.Uri
import android.os.Build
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

  private fun permissionResult(response: PermissionsResponse?, permission: String): Map<String, Any?> {
    val granted = response?.status == PermissionsStatus.GRANTED
    return mapOf(
      "granted" to granted,
      "missing" to if (granted) emptyList<String>() else listOf(NetworkRules.permissionName(permission)),
      "canAskAgain" to (response?.canAskAgain ?: true),
    )
  }

  private fun permissionStatus(role: String, ask: Boolean, promise: Promise) {
    if (role != "sender" && role != "receiver") throw P2pException("invalid_payload", "Unknown role $role")
    val permission = NetworkRules.requiredPermission(Build.VERSION.SDK_INT)
    val permissions = appContext.permissions ?: throw Exceptions.PermissionsModuleNotFound()
    val listener = { result: Map<String, PermissionsResponse> -> promise.resolve(permissionResult(result[permission], permission)) }
    if (ask) permissions.askForPermissions(listener, permission) else permissions.getPermissions(listener, permission)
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

    AsyncFunction("getPermissionStatus") { role: String, promise: Promise -> permissionStatus(role, false, promise) }

    AsyncFunction("requestPermissions") { role: String, promise: Promise -> permissionStatus(role, true, promise) }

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
        val dir = appPath(destDir)
        val skip = JsonFields.list(options, "skipItemIds").orEmpty().filterIsInstance<String>().filter(P2p::isItemId).toSet()
        JsValues.of(receiverRuntime().download(dir, skip))
      }
    }

    AsyncFunction("cancel") Coroutine { ->
      io { synchronized(lock) { receiver }?.cancel() }
    }

    AsyncFunction("saveToLibrary") Coroutine { uri: String, displayName: String, mime: String ->
      io {
        val file = appPath(uri)
        if (!file.isFile) throw P2pError("not_found", "No such file")
        if (!P2p.MIME.matches(mime.lowercase())) throw P2pError("invalid_payload", "Not an image type")
        mapOf("uri" to LibrarySaver(context).save(file, displayName, mime.lowercase()))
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
