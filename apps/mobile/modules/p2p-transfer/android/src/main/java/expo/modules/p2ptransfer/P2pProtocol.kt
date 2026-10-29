package expo.modules.p2ptransfer

import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.security.SecureRandom

/**
 * The pure rules of the P2P share protocol (docs/tech-stack.md 7.5), the Kotlin counterpart of
 * `packages/core/src/p2p-protocol.ts`. The unit tests reproduce that file's test vectors.
 */
object P2p {
  const val PROTOCOL_VERSION = 1

  const val SESSION_ID_BYTES = 16
  const val SESSION_KEY_BYTES = 32
  const val CODE_DIGITS = 8
  const val VERIFICATION_DIGITS = 6

  const val CHUNK_BYTES = 65_536
  const val TAG_BYTES = 16
  const val NONCE_BYTES = 12
  const val WIRE_CHUNK_BYTES = CHUNK_BYTES + TAG_BYTES

  const val MAX_ITEMS = 2000
  const val MAX_ITEM_BYTES = 200L * 1024 * 1024

  /** The most a receiver agrees to take in one session, however much room it has. */
  const val MAX_SESSION_BYTES = 8L * 1024 * 1024 * 1024

  /** Room the receiver leaves free on the phone when it takes a session. */
  const val DISK_MARGIN_BYTES = 256L * 1024 * 1024
  const val MANIFEST_PAGE_ITEMS = 50
  const val ITEM_NAME_MAX = 128
  const val LONG_EDGE_PX = 2048
  const val RESIZE_JPEG_QUALITY = 90
  const val REENCODE_JPEG_QUALITY = 95
  const val NAME_MAX_CHARS = 40
  const val PREPARE_AHEAD = 32

  const val IDLE_TIMEOUT_MS = 30L * 60_000
  const val PEER_STALE_MS = 60_000L
  const val JOIN_APPROVAL_TIMEOUT_MS = 120_000L
  const val LONG_POLL_MS = 25_000L
  const val REQUEST_TIMEOUT_MS = 30_000L
  const val HOTSPOT_START_TIMEOUT_MS = 20_000L
  const val WIFI_JOIN_TIMEOUT_MS = 45_000L
  const val DISCOVERY_TIMEOUT_MS = 15_000L
  const val FILE_ATTEMPTS = 3
  val RETRY_BACKOFF_MS = longArrayOf(1_000, 2_000, 4_000)
  const val PAIR_RATE_PER_MINUTE = 5
  const val PAIR_MAX_PER_SESSION = 20

  const val NSD_SERVICE_TYPE = "_hereandthen._tcp"
  const val NSD_NAME_PREFIX = "hat-"

  const val LABEL_AUTH = "hereandthen/p2p/v1/auth"
  const val LABEL_META = "hereandthen/p2p/v1/meta"
  const val LABEL_FILE = "hereandthen/p2p/v1/file"
  const val LABEL_PAIR = "hereandthen/p2p/v1/pair"
  const val LABEL_SAS = "hereandthen/p2p/v1/sas"
  const val LABEL_CODE = "hereandthen/p2p/v1/code"

  const val QR_PREFIX = "hereandthen://share/join?"

  /** A hard cap on a request body: one sealed chunk. Larger bodies are refused before they are read. */
  const val MAX_BODY_BYTES = WIRE_CHUNK_BYTES

  val random: SecureRandom = SecureRandom()

  fun randomBytes(length: Int, rng: SecureRandom = random): ByteArray = ByteArray(length).also { rng.nextBytes(it) }

  fun sha256(vararg parts: ByteArray): ByteArray {
    val md = MessageDigest.getInstance("SHA-256")
    for (part in parts) md.update(part)
    return md.digest()
  }

  fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it.toInt() and 0xff) }

  fun utf8(text: String): ByteArray = text.toByteArray(Charsets.UTF_8)

  // ---- ids, keys and names -------------------------------------------------------------------

  fun generateSessionId(rng: SecureRandom = random): String = Base64Url.encode(randomBytes(SESSION_ID_BYTES, rng))

  private fun isBase64UrlOf(text: String?, bytes: Int): Boolean =
    text != null && text.length == Base64Url.length(bytes) && Base64Url.decode(text) != null

  fun isSessionId(text: String?): Boolean = isBase64UrlOf(text, SESSION_ID_BYTES)

  fun isSessionKey(text: String?): Boolean = isBase64UrlOf(text, SESSION_KEY_BYTES)

  fun isNonce(text: String?): Boolean = isBase64UrlOf(text, NONCE_BYTES)

  fun isClientId(text: String?): Boolean = isBase64UrlOf(text, 16)

  /** An uncompressed P-256 public key (0x04, X, Y; 65 bytes) as base64url, 87 characters. */
  fun isP256PublicKey(text: String?): Boolean {
    if (text == null || text.length != Base64Url.length(65)) return false
    val bytes = Base64Url.decode(text) ?: return false
    return bytes[0] == 0x04.toByte()
  }

  private val ITEM_ID = Regex("^[A-Za-z0-9_-]{1,64}$")

  fun isItemId(id: String?): Boolean = id != null && ITEM_ID.matches(id)

  private fun isUnsafeNameChar(cp: Int): Boolean =
    cp <= 0x1f || (cp in 0x7f..0x9f) || (cp in 0x200b..0x200f) || (cp in 0x2028..0x202e) ||
      (cp in 0x2066..0x2069) || cp == 0xfeff

  /** Control, zero-width and bidirectional characters turned into spaces, spaces collapsed and trimmed. */
  fun cleanText(text: String): String {
    val sb = StringBuilder()
    var i = 0
    while (i < text.length) {
      val cp = text.codePointAt(i)
      i += Character.charCount(cp)
      if (isUnsafeNameChar(cp) || Character.isWhitespace(cp) || Character.isSpaceChar(cp)) sb.append(' ') else sb.appendCodePoint(cp)
    }
    return sb.toString().replace(Regex(" +"), " ").trim()
  }

  /** `sanitizeP2pName`: the text cleaned and cut to 40 characters. */
  fun sanitizeName(text: String): String {
    val points = cleanText(text).codePoints().limit(NAME_MAX_CHARS.toLong()).toArray()
    return String(points, 0, points.size).trim()
  }

  // ---- QR payload ----------------------------------------------------------------------------

  data class QrPayload(
    val sessionId: String,
    val key: String,
    val mode: String, // "hotspot" or "lan"
    val host: String,
    val port: Int,
    val ssid: String? = null,
    val passphrase: String? = null,
  )

  /** Octets are plain decimal without leading zeros (`010.0.0.1` is 8.0.0.1 to `inet_aton`): the same rule as `isPrivateIPv4` in @hereandthen/core. */
  private val IPV4 = Regex("^(0|[1-9]\\d{0,2})\\.(0|[1-9]\\d{0,2})\\.(0|[1-9]\\d{0,2})\\.(0|[1-9]\\d{0,2})$")

  fun isPrivateIPv4(host: String): Boolean {
    val m = IPV4.matchEntire(host) ?: return false
    val n = m.groupValues.drop(1).map { it.toInt() }
    if (n.any { it > 255 }) return false
    val (a, b) = n
    return a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168) || (a == 169 && b == 254)
  }

  fun isValidQrPayload(p: QrPayload): Boolean {
    if (!isSessionId(p.sessionId) || !isSessionKey(p.key)) return false
    if (!isPrivateIPv4(p.host) || p.port !in 1..65_535) return false
    if (p.mode == "lan") return p.ssid == null && p.passphrase == null
    if (p.mode != "hotspot") return false
    val ssid = p.ssid
    val pass = p.passphrase
    return ssid != null && ssid.isNotEmpty() && utf8(ssid).size <= 32 &&
      pass != null && pass.length in 8..63 && pass.all { it in ' '..'~' }
  }

  // JavaScript encodeURIComponent leaves these alone: A-Z a-z 0-9 - _ . ! ~ * ' ( )
  private const val URI_UNRESERVED = "-_.!~*'()"

  fun encodeUriComponent(text: String): String {
    val out = StringBuilder()
    for (b in utf8(text)) {
      val c = (b.toInt() and 0xff).toChar()
      if (c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9' || URI_UNRESERVED.indexOf(c) >= 0) {
        out.append(c)
      } else {
        out.append('%').append("0123456789ABCDEF"[(b.toInt() shr 4) and 0xf]).append("0123456789ABCDEF"[b.toInt() and 0xf])
      }
    }
    return out.toString()
  }

  /** Strict percent decoding (`decodeURIComponent`: '+' stays a plus); null for a bad escape or invalid UTF-8. */
  fun decodeUriComponent(text: String): String? {
    val out = ByteArrayOutputStream()
    var i = 0
    while (i < text.length) {
      val cp = text.codePointAt(i)
      if (cp == '%'.code) {
        if (i + 3 > text.length) return null
        val hi = Character.digit(text[i + 1], 16)
        val lo = Character.digit(text[i + 2], 16)
        if (hi < 0 || lo < 0) return null
        out.write(hi * 16 + lo)
        i += 3
      } else {
        out.write(utf8(String(Character.toChars(cp))))
        i += Character.charCount(cp)
      }
    }
    return try {
      Charsets.UTF_8.newDecoder()
        .onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
        .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT)
        .decode(java.nio.ByteBuffer.wrap(out.toByteArray()))
        .toString()
    } catch (_: java.nio.charset.CharacterCodingException) {
      null
    }
  }

  /** The text of the QR: `hereandthen://share/join?v=1&s=..&k=..&m=h|l&h=..&p=..` plus `&i=..&w=..` for a hotspot. */
  fun encodeQrPayload(p: QrPayload): String {
    require(isValidQrPayload(p)) { "Invalid P2P QR payload" }
    val parts = mutableListOf(
      "v=$PROTOCOL_VERSION",
      "s=${p.sessionId}",
      "k=${p.key}",
      "m=${if (p.mode == "hotspot") "h" else "l"}",
      "h=${p.host}",
      "p=${p.port}",
    )
    if (p.mode == "hotspot") {
      parts.add("i=${encodeUriComponent(p.ssid!!)}")
      parts.add("w=${encodeUriComponent(p.passphrase!!)}")
    }
    return QR_PREFIX + parts.joinToString("&")
  }

  sealed class QrDecode {
    data class Ok(val payload: QrPayload) : QrDecode()
    data class Failed(val reason: String) : QrDecode() // not_p2p, unsupported_version, malformed
  }

  fun decodeQrPayload(text: String): QrDecode {
    val trimmed = text.trim()
    if (!trimmed.startsWith(QR_PREFIX)) return QrDecode.Failed("not_p2p")
    val params = LinkedHashMap<String, String>()
    for (pair in trimmed.substring(QR_PREFIX.length).split('&')) {
      val eq = pair.indexOf('=')
      if (eq < 1) return QrDecode.Failed("malformed")
      val name = pair.substring(0, eq)
      if (params.containsKey(name)) return QrDecode.Failed("malformed")
      params[name] = decodeUriComponent(pair.substring(eq + 1)) ?: return QrDecode.Failed("malformed")
    }
    val version = params["v"] ?: return QrDecode.Failed("malformed")
    if (!Regex("^\\d{1,3}$").matches(version)) return QrDecode.Failed("malformed")
    if (version.toInt() != PROTOCOL_VERSION) return QrDecode.Failed("unsupported_version")
    val mode = when (params["m"]) {
      "h" -> "hotspot"
      "l" -> "lan"
      else -> return QrDecode.Failed("malformed")
    }
    val portText = params["p"].orEmpty()
    val port = if (Regex("^\\d{1,5}$").matches(portText)) portText.toInt() else -1
    val payload = QrPayload(
      sessionId = params["s"] ?: return QrDecode.Failed("malformed"),
      key = params["k"] ?: return QrDecode.Failed("malformed"),
      mode = mode,
      host = params["h"] ?: return QrDecode.Failed("malformed"),
      port = port,
      ssid = params["i"],
      passphrase = params["w"],
    )
    return if (isValidQrPayload(payload)) QrDecode.Ok(payload) else QrDecode.Failed("malformed")
  }

  // ---- session code --------------------------------------------------------------------------

  /** Eight uniformly random digits, without modulo bias. */
  fun generateSessionCode(rng: SecureRandom = random): String {
    val code = StringBuilder()
    while (code.length < CODE_DIGITS) {
      for (b in randomBytes(16, rng)) {
        val v = b.toInt() and 0xff
        if (v < 250 && code.length < CODE_DIGITS) code.append(('0'.code + v % 10).toChar())
      }
    }
    return code.toString()
  }

  /** The eight digits in what a person typed (spaces, dashes, dots, full-width digits are accepted), else null. */
  fun normalizeSessionCode(input: String): String? {
    val sb = StringBuilder()
    for (ch in input) {
      when {
        ch in '０'..'９' -> sb.append(('0'.code + (ch - '０')).toChar())
        ch.isWhitespace() || ch == ' ' || ch == '-' || ch == '–' || ch == '—' || ch == '.' -> Unit
        else -> sb.append(ch)
      }
    }
    val digits = sb.toString()
    return if (digits.length == CODE_DIGITS && digits.all { it in '0'..'9' }) digits else null
  }

  /** `hat-` and 8 hex digits of SHA-256(`hereandthen/p2p/v1/code` NUL code): the NSD instance name of a LAN session. */
  fun sessionCodeServiceName(code: String): String =
    NSD_NAME_PREFIX + hex(sha256(utf8("$LABEL_CODE\u0000$code")).copyOf(4))

  // ---- verification code ---------------------------------------------------------------------

  /** The six digits both screens show when a device joins with the session code. */
  fun verificationCode(sessionId: String, senderPublicKey: String, receiverPublicKey: String): String {
    require(isSessionId(sessionId) && isP256PublicKey(senderPublicKey) && isP256PublicKey(receiverPublicKey)) {
      "Invalid session id or public key"
    }
    val digest = sha256(
      utf8("$LABEL_SAS\u0000$sessionId\u0000"),
      Base64Url.decode(senderPublicKey)!!,
      Base64Url.decode(receiverPublicKey)!!,
    )
    val n = ((digest[0].toLong() and 0xff) shl 24) or ((digest[1].toLong() and 0xff) shl 16) or
      ((digest[2].toLong() and 0xff) shl 8) or (digest[3].toLong() and 0xff)
    return (n % 1_000_000L).toString().padStart(VERIFICATION_DIGITS, '0')
  }

  /** The commitment to a public key in `POST /pair`: base64url of SHA-256 of the key bytes. */
  fun publicKeyCommitment(publicKey: String): String {
    val bytes = Base64Url.decode(publicKey) ?: throw IllegalArgumentException("Invalid public key")
    return Base64Url.encode(sha256(bytes))
  }

  // ---- framing -------------------------------------------------------------------------------

  fun chunkCount(plainBytes: Long): Int = maxOf(1L, (plainBytes + CHUNK_BYTES - 1) / CHUNK_BYTES).toInt()

  fun wireBytes(plainBytes: Long): Long = plainBytes + TAG_BYTES.toLong() * chunkCount(plainBytes)

  /** The nonce of chunk `index`: the base with the index XORed (big-endian) into its last 8 bytes. */
  fun chunkNonce(base: ByteArray, index: Long): ByteArray {
    require(base.size == NONCE_BYTES) { "A nonce base is 12 bytes" }
    require(index >= 0) { "Invalid chunk index" }
    val out = base.copyOf()
    var rest = index
    var i = NONCE_BYTES - 1
    while (i >= NONCE_BYTES - 8 && rest > 0) {
      out[i] = (out[i].toInt() xor (rest and 0xff).toInt()).toByte()
      rest = rest shr 8
      i--
    }
    return out
  }

  fun fileAad(itemId: String, last: Boolean): ByteArray = utf8("file|$itemId|${if (last) 1 else 0}")

  /** Additional data of a sealed JSON body: `meta|<s2r|r2s>|<METHOD> <path without query>`. */
  fun metaAad(direction: String, method: String, path: String): ByteArray = utf8("meta|$direction|$method $path")

  fun pairAad(sessionId: String, requestId: String): ByteArray = utf8("pair|$sessionId|$requestId")

  /** The byte range of a `Range` header over the wire bytes; null when the sender must answer `416 range_invalid`. */
  fun parseRange(header: String?, wireBytes: Long): LongRange? {
    if (header.isNullOrEmpty()) return 0L..(wireBytes - 1)
    val m = Regex("^bytes=(\\d{1,15})-(\\d{0,15})$").matchEntire(header.trim()) ?: return null
    val start = m.groupValues[1].toLong()
    val end = if (m.groupValues[2].isEmpty()) wireBytes - 1 else minOf(m.groupValues[2].toLong(), wireBytes - 1)
    if (start % WIRE_CHUNK_BYTES != 0L || start >= wireBytes || end < start) return null
    return start..end
  }

  /** The name a received file is stored under: `<id>.<extension of the mime type>`. */
  fun receivedFileName(id: String, mime: String): String = "$id.${EXTENSIONS[mime] ?: "img"}"

  private val EXTENSIONS = mapOf(
    "image/jpeg" to "jpg",
    "image/png" to "png",
    "image/webp" to "webp",
    "image/heic" to "heic",
    "image/heif" to "heif",
    "image/gif" to "gif",
    "image/avif" to "avif",
    "image/bmp" to "bmp",
  )

  val MIME = Regex("^image/[a-z0-9][a-z0-9.+-]{0,40}$")
  val SHA256_HEX = Regex("^[0-9a-f]{64}$")
}
