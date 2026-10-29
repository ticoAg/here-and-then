package expo.modules.p2ptransfer

import java.util.Base64

/** base64url without padding (RFC 4648 section 5), the encoding of every id, key and nonce of the protocol. */
object Base64Url {
  private val ALPHABET = Regex("^[A-Za-z0-9_-]*$")

  fun encode(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

  /** The bytes of canonical base64url text, or null: padding, other characters and non-canonical trailing bits are refused. */
  fun decode(text: String): ByteArray? {
    if (!ALPHABET.matches(text) || text.length % 4 == 1) return null
    val bytes = try {
      Base64.getUrlDecoder().decode(text)
    } catch (_: IllegalArgumentException) {
      return null
    }
    return if (encode(bytes) == text) bytes else null
  }

  /** Characters of `bytes` bytes in base64url. */
  fun length(bytes: Int): Int = (bytes * 4 + 2) / 3
}
