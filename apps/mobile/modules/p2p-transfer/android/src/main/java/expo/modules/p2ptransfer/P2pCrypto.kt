package expo.modules.p2ptransfer

import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.GeneralSecurityException
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** HKDF, AES-256-GCM, P-256 ECDH and the sealed JSON of docs/tech-stack.md 7.5, on `java.security` / `javax.crypto` only. */
object P2pCrypto {
  // ---- HKDF-SHA256 (RFC 5869) ----------------------------------------------------------------

  fun hkdfSha256(ikm: ByteArray, salt: ByteArray, info: ByteArray, length: Int): ByteArray {
    require(length in 1..255 * 32) { "HKDF length" }
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(if (salt.isEmpty()) ByteArray(32) else salt, "HmacSHA256"))
    val prk = mac.doFinal(ikm)
    mac.init(SecretKeySpec(prk, "HmacSHA256"))
    val out = ByteArray(length)
    var previous = ByteArray(0)
    var offset = 0
    var counter = 1
    while (offset < length) {
      mac.update(previous)
      mac.update(info)
      mac.update(counter.toByte())
      previous = mac.doFinal()
      val n = minOf(previous.size, length - offset)
      System.arraycopy(previous, 0, out, offset, n)
      offset += n
      counter++
    }
    return out
  }

  // ---- keys derived from the session key -----------------------------------------------------

  fun sessionKeyBytes(key: String): ByteArray {
    val bytes = Base64Url.decode(key)
    if (!P2p.isSessionKey(key) || bytes == null) throw P2pError("invalid_payload", "Invalid session key")
    return bytes
  }

  /** The bearer token: HKDF-SHA256(key, salt = session id, info = auth label, 16 bytes) as base64url. */
  fun deriveAuthToken(sessionId: String, key: ByteArray): String =
    Base64Url.encode(hkdfSha256(key, P2p.utf8(sessionId), P2p.utf8(P2p.LABEL_AUTH), 16))

  fun deriveMetaKey(sessionId: String, key: ByteArray): ByteArray =
    hkdfSha256(key, P2p.utf8(sessionId), P2p.utf8(P2p.LABEL_META), 32)

  fun deriveFileKey(sessionId: String, key: ByteArray, itemId: String): ByteArray =
    hkdfSha256(key, P2p.utf8(sessionId), P2p.utf8("${P2p.LABEL_FILE}\u0000$itemId"), 32)

  /** Compares two secrets without leaking where they differ. */
  fun constantTimeEquals(a: ByteArray, b: ByteArray): Boolean = MessageDigest.isEqual(a, b)

  // ---- AES-256-GCM ---------------------------------------------------------------------------

  /** Seals `plain`; the result is ciphertext followed by the 16-byte tag. */
  fun seal(key: ByteArray, nonce: ByteArray, aad: ByteArray, plain: ByteArray, offset: Int = 0, length: Int = plain.size): ByteArray {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(P2p.TAG_BYTES * 8, nonce))
    cipher.updateAAD(aad)
    return cipher.doFinal(plain, offset, length)
  }

  /** Opens ciphertext plus tag; a wrong key, nonce, additional data or a flipped bit is `decrypt_failed`. */
  fun open(key: ByteArray, nonce: ByteArray, aad: ByteArray, sealed: ByteArray, offset: Int = 0, length: Int = sealed.size): ByteArray {
    if (length < P2p.TAG_BYTES) throw P2pError("decrypt_failed", "Chunk shorter than its tag")
    try {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(P2p.TAG_BYTES * 8, nonce))
      cipher.updateAAD(aad)
      return cipher.doFinal(sealed, offset, length)
    } catch (e: GeneralSecurityException) {
      throw P2pError("decrypt_failed", "Authentication failed", e)
    }
  }

  // ---- sealed JSON ---------------------------------------------------------------------------

  /** A sealed body and the nonce base to send in `X-HAT-Nonce`. */
  class Sealed(val nonceBase: ByteArray, val body: ByteArray) {
    val nonceHeader: String get() = Base64Url.encode(nonceBase)
  }

  /**
   * Seals one JSON body as exactly one chunk (index 0, which is the last): nonce base random,
   * additional data `meta|<direction>|<METHOD> <path>`.
   */
  fun sealJson(metaKey: ByteArray, direction: String, method: String, path: String, json: ByteArray, rng: SecureRandom = P2p.random): Sealed {
    if (json.size > P2p.CHUNK_BYTES) throw P2pError("internal", "Sealed body too large")
    val base = P2p.randomBytes(P2p.NONCE_BYTES, rng)
    val body = seal(metaKey, P2p.chunkNonce(base, 0), P2p.metaAad(direction, method, path), json)
    return Sealed(base, body)
  }

  fun openJson(metaKey: ByteArray, direction: String, method: String, path: String, nonceHeader: String?, body: ByteArray): ByteArray {
    val base = nonceHeader?.let { Base64Url.decode(it) }
    if (base == null || base.size != P2p.NONCE_BYTES) throw P2pError("invalid_payload", "Missing or malformed X-HAT-Nonce")
    return open(metaKey, P2p.chunkNonce(base, 0), P2p.metaAad(direction, method, path), body)
  }

  // ---- P-256 ECDH ----------------------------------------------------------------------------

  private val curve: ECParameterSpec by lazy {
    AlgorithmParameters.getInstance("EC").run {
      init(ECGenParameterSpec("secp256r1"))
      getParameterSpec(ECParameterSpec::class.java)
    }
  }

  private val P = BigInteger("ffffffff00000001000000000000000000000000ffffffffffffffffffffffff", 16)
  private val B = BigInteger("5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b", 16)

  fun generateKeyPair(): KeyPair = KeyPairGenerator.getInstance("EC").run {
    initialize(ECGenParameterSpec("secp256r1"))
    generateKeyPair()
  }

  private fun fixed32(value: BigInteger): ByteArray {
    val raw = value.toByteArray()
    val out = ByteArray(32)
    val n = minOf(raw.size, 32)
    System.arraycopy(raw, raw.size - n, out, 32 - n, n)
    return out
  }

  /** The uncompressed point: 0x04, X, Y (65 bytes). */
  fun encodePublicKey(key: PublicKey): ByteArray {
    val w = (key as ECPublicKey).w
    return byteArrayOf(0x04) + fixed32(w.affineX) + fixed32(w.affineY)
  }

  /** Reads an uncompressed P-256 point; refuses a point that is not on the curve. */
  fun decodePublicKey(bytes: ByteArray): PublicKey {
    if (bytes.size != 65 || bytes[0] != 0x04.toByte()) throw P2pError("invalid_payload", "Not an uncompressed P-256 point")
    val x = BigInteger(1, bytes.copyOfRange(1, 33))
    val y = BigInteger(1, bytes.copyOfRange(33, 65))
    if (x >= P || y >= P) throw P2pError("invalid_payload", "Point out of range")
    // y^2 = x^3 - 3x + b (mod p)
    val left = y.multiply(y).mod(P)
    val right = x.pow(3).subtract(x.multiply(BigInteger.valueOf(3))).add(B).mod(P)
    if (left != right) throw P2pError("invalid_payload", "Point not on the curve")
    try {
      return KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(x, y), curve))
    } catch (e: GeneralSecurityException) {
      throw P2pError("invalid_payload", "Invalid public key", e)
    }
  }

  fun privateKeyFromScalar(scalar: ByteArray): PrivateKey =
    KeyFactory.getInstance("EC").generatePrivate(ECPrivateKeySpec(BigInteger(1, scalar), curve))

  /** The x coordinate of the shared point, 32 bytes. */
  fun ecdhSharedSecret(privateKey: PrivateKey, peerPublic: PublicKey): ByteArray {
    val agreement = KeyAgreement.getInstance("ECDH")
    agreement.init(privateKey)
    agreement.doPhase(peerPublic, true)
    return agreement.generateSecret()
  }

  /** The key that seals the session key in a pair answer: HKDF(shared x, salt = session id, info = pair label). */
  fun derivePairKey(sessionId: String, sharedSecret: ByteArray): ByteArray =
    hkdfSha256(sharedSecret, P2p.utf8(sessionId), P2p.utf8(P2p.LABEL_PAIR), 32)

  /** `base64url(nonce(12) || AES-GCM(pairKey, sessionKey))`, additional data `pair|<session id>|<request id>`. */
  fun sealSessionKey(pairKey: ByteArray, sessionId: String, requestId: String, sessionKey: ByteArray, rng: SecureRandom = P2p.random): String {
    val nonce = P2p.randomBytes(P2p.NONCE_BYTES, rng)
    return Base64Url.encode(nonce + seal(pairKey, nonce, P2p.pairAad(sessionId, requestId), sessionKey))
  }

  fun openSessionKey(pairKey: ByteArray, sessionId: String, requestId: String, sealed: String): ByteArray {
    val bytes = Base64Url.decode(sealed)
    if (bytes == null || bytes.size != P2p.NONCE_BYTES + P2p.SESSION_KEY_BYTES + P2p.TAG_BYTES) {
      throw P2pError("invalid_payload", "Malformed sealed session key")
    }
    val plain = open(pairKey, bytes.copyOfRange(0, P2p.NONCE_BYTES), P2p.pairAad(sessionId, requestId), bytes, P2p.NONCE_BYTES, bytes.size - P2p.NONCE_BYTES)
    if (plain.size != P2p.SESSION_KEY_BYTES) throw P2pError("invalid_payload", "Wrong session key length")
    return plain
  }
}
