package expo.modules.p2ptransfer

import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.Locale

/**
 * A failure with a P2P error code (docs/tech-stack.md 7.5). The JS code is `ERR_P2P_` plus the
 * code in upper case, e.g. `peer_not_found` becomes `ERR_P2P_PEER_NOT_FOUND`.
 */
class P2pException(p2pCode: String, message: String) :
  CodedException("ERR_P2P_" + p2pCode.uppercase(Locale.ROOT), message, null)

/**
 * JS surface of the P2P transfer module. This is a skeleton: it declares the whole contract of
 * `modules/p2p-transfer/src/P2pTransfer.types.ts` so the app autolinks and the TypeScript side
 * can be built against it, but every call but `isImplemented` and `getCapabilities` rejects
 * `ERR_P2P_NOT_IMPLEMENTED`. The native implementation replaces the bodies below; events go out
 * as `sendEvent("onEvent", map)` with the `type` field of `P2pEvent`.
 */
class P2pTransferModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("P2pTransfer")

    // One stream for everything (state, joinRequest, joinPhase, peer, progress, fileReceived,
    // fileFailed, error, ended); see `P2pEvent`.
    Events("onEvent")

    // The implementation returns true. The app treats the module as absent while this is false.
    Function("isImplemented") { -> false }

    AsyncFunction("getCapabilities") { ->
      mapOf(
        "apiLevel" to android.os.Build.VERSION.SDK_INT,
        "hotspot" to false,
        "lan" to false,
        "wifiEnabled" to false,
        "wifiConnected" to false,
        "locationEnabled" to false,
        "deviceName" to android.os.Build.MODEL,
      )
    }

    AsyncFunction("getPermissionStatus") { _: String -> notImplemented() }

    AsyncFunction("requestPermissions") { _: String -> notImplemented() }

    AsyncFunction("startSession") { _: Map<String, Any?> -> notImplemented() }

    AsyncFunction("setManifest") { _: Map<String, Any?> -> notImplemented() }

    AsyncFunction("approveJoin") { _: String, _: Boolean -> notImplemented() }

    AsyncFunction("endSession") { -> notImplemented() }

    AsyncFunction("joinWithQr") { _: String -> notImplemented() }

    AsyncFunction("joinWithCode") { _: String -> notImplemented() }

    AsyncFunction("download") { _: String, _: Map<String, Any?> -> notImplemented() }

    AsyncFunction("cancel") { -> notImplemented() }

    AsyncFunction("saveToLibrary") { _: String, _: String, _: String -> notImplemented() }
  }

  private fun notImplemented() {
    throw P2pException("not_implemented", "The P2P transfer module is not implemented yet")
  }
}
