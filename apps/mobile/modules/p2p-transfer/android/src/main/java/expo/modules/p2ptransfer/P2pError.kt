package expo.modules.p2ptransfer

/**
 * A failure with a P2P error code (docs/tech-stack.md 7.5, `P2P_ERROR_CODES`). The pure code of
 * the module throws this; the Expo layer turns it into an `ERR_P2P_<CODE>` rejection and the HTTP
 * layer into `{ "error": "<code>" }` with [P2pErrors.httpStatus].
 */
class P2pError(val code: String, message: String? = null, cause: Throwable? = null) :
  Exception(message ?: code, cause)

object P2pErrors {
  val ALL: Set<String> = setOf(
    "unsupported",
    "not_implemented",
    "permission_denied",
    "hotspot_unavailable",
    "hotspot_failed",
    "wifi_join_failed",
    "wifi_join_denied",
    "lan_unavailable",
    "peer_not_found",
    "invalid_payload",
    "version_unsupported",
    "unauthorized",
    "join_denied",
    "join_timeout",
    "busy",
    "session_ended",
    "session_expired",
    "too_many_items",
    "not_found",
    "not_ready",
    "range_invalid",
    "decrypt_failed",
    "hash_mismatch",
    "source_unavailable",
    "disk_full",
    "network_lost",
    "timeout",
    "cancelled",
    "internal",
  )

  /** The status of an HTTP error answer (`p2pHttpStatus` in @hereandthen/core). */
  fun httpStatus(code: String): Int = when (code) {
    "invalid_payload", "version_unsupported" -> 400
    "unauthorized" -> 401
    "join_denied" -> 403
    "not_found" -> 404
    "join_timeout" -> 408
    "busy" -> 409
    "session_ended", "session_expired" -> 410
    "too_many_items" -> 413
    "range_invalid" -> 416
    "source_unavailable" -> 422
    "not_ready" -> 425
    else -> 500
  }

  /** The code of an HTTP error answer when the sender sent one this build knows, else null. */
  fun fromHttp(code: String?): String? = code?.takeIf { it in ALL }
}
