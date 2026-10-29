package expo.modules.p2ptransfer

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The test vectors of docs/tech-stack.md 7.5, as `packages/core/test/p2p-protocol.test.ts` pins them. */
class CryptoVectorsTest {
  private fun hex(bytes: ByteArray) = P2p.hex(bytes)

  @Test fun hkdfMatchesRfc5869Case1() {
    val okm = P2pCrypto.hkdfSha256(
      ByteArray(22) { 0x0b },
      ByteArray(13) { it.toByte() },
      ByteArray(10) { (0xf0 + it).toByte() },
      42,
    )
    assertEquals("3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865", hex(okm))
  }

  @Test fun derivesTheTokenAndTheKeys() {
    val key = Vectors.keyBytes
    assertEquals("LZOyqkPPUOwaLOaQDeq38w", P2pCrypto.deriveAuthToken(Vectors.SID, key))
    assertEquals("d349cffc5cc45adbdf6c01105eb09a92d10982fd06c54c4e5575fef19707854b", hex(P2pCrypto.deriveMetaKey(Vectors.SID, key)))
    assertEquals("7fd1b4e6bf3091a1cc9f81658185bc2bbf978fb950202f836979dc0863338ef4", hex(P2pCrypto.deriveFileKey(Vectors.SID, key, "p1")))
    assertNotEquals(hex(P2pCrypto.deriveFileKey(Vectors.SID, key, "p1")), hex(P2pCrypto.deriveFileKey(Vectors.SID, key, "p2")))
  }

  @Test fun theSessionKeyAndIdAreWhatTheVectorsSay() {
    assertArrayEquals(ByteArray(32) { (255 - it).toByte() }, Vectors.keyBytes)
    assertArrayEquals(ByteArray(16) { it.toByte() }, Base64Url.decode(Vectors.SID))
    assertTrue(P2p.isSessionId(Vectors.SID))
    assertTrue(P2p.isSessionKey(Vectors.KEY))
    assertFalse(P2p.isSessionId(Vectors.KEY))
    assertFalse(P2p.isSessionKey(Vectors.SID))
  }

  @Test fun chunkNoncesXorTheIndexIntoTheBase() {
    val base = ByteArray(12) { (it * 3).toByte() }
    assertEquals("AAMGCQwPEhUYGx4h", Base64Url.encode(base))
    assertEquals("000306090c0f1215181b1e21", hex(P2p.chunkNonce(base, 0)))
    assertEquals("000306090c0f1215181b1e24", hex(P2p.chunkNonce(base, 5)))
    assertEquals("000306090c0f1215181b1f21", hex(P2p.chunkNonce(base, 256)))
    assertEquals("000000000000000001020304", hex(P2p.chunkNonce(ByteArray(12), 0x01020304)))
    assertThrows(IllegalArgumentException::class.java) { P2p.chunkNonce(ByteArray(11), 0) }
    assertThrows(IllegalArgumentException::class.java) { P2p.chunkNonce(base, -1) }
  }

  @Test fun sealsHelloPhotoLikeTheReference() {
    val fileKey = P2pCrypto.deriveFileKey(Vectors.SID, Vectors.keyBytes, "p1")
    val base = Base64Url.decode("AAMGCQwPEhUYGx4h")!!
    val sealed = P2pCrypto.seal(fileKey, P2p.chunkNonce(base, 0), P2p.fileAad("p1", true), "hello photo".toByteArray())
    assertEquals("ec081acbf111529845012c5c06132f9498123210880a92606a1260", hex(sealed))
    assertEquals("hello photo", String(P2pCrypto.open(fileKey, P2p.chunkNonce(base, 0), P2p.fileAad("p1", true), sealed)))
  }

  @Test fun theAdditionalDataBindsTheChunkToItsFileAndPosition() {
    val fileKey = P2pCrypto.deriveFileKey(Vectors.SID, Vectors.keyBytes, "p1")
    val nonce = ByteArray(12)
    val sealed = P2pCrypto.seal(fileKey, nonce, P2p.fileAad("p1", true), "x".toByteArray())
    // The same bytes presented as a non-last chunk, as another file, or under another nonce do not open.
    for (aad in listOf(P2p.fileAad("p1", false), P2p.fileAad("p2", true))) {
      assertEquals("decrypt_failed", assertThrows(P2pError::class.java) { P2pCrypto.open(fileKey, nonce, aad, sealed) }.code)
    }
    assertEquals("decrypt_failed", assertThrows(P2pError::class.java) { P2pCrypto.open(fileKey, P2p.chunkNonce(nonce, 1), P2p.fileAad("p1", true), sealed) }.code)
    val flipped = sealed.copyOf().also { it[0] = (it[0].toInt() xor 1).toByte() }
    assertEquals("decrypt_failed", assertThrows(P2pError::class.java) { P2pCrypto.open(fileKey, nonce, P2p.fileAad("p1", true), flipped) }.code)
  }

  @Test fun spellsTheAdditionalData() {
    assertEquals("file|p1|1", String(P2p.fileAad("p1", true)))
    assertEquals("file|p1|0", String(P2p.fileAad("p1", false)))
    assertEquals("meta|s2r|GET /manifest", String(P2p.metaAad("s2r", "GET", "/manifest")))
    assertEquals("pair|sid|rid", String(P2p.pairAad("sid", "rid")))
  }

  @Test fun pairsLikeTheReference() {
    val senderPrivate = P2pCrypto.privateKeyFromScalar(ByteArray(32) { 7 })
    val receiverPrivate = P2pCrypto.privateKeyFromScalar(ByteArray(32) { 9 })
    val senderPublic = P2pCrypto.decodePublicKey(Base64Url.decode(Vectors.SENDER_PUB)!!)
    val receiverPublic = P2pCrypto.decodePublicKey(Base64Url.decode(Vectors.RECEIVER_PUB)!!)

    // The public keys survive a decode and an encode.
    assertEquals(Vectors.SENDER_PUB, Base64Url.encode(P2pCrypto.encodePublicKey(senderPublic)))
    assertEquals(Vectors.RECEIVER_PUB, Base64Url.encode(P2pCrypto.encodePublicKey(receiverPublic)))

    val shared = P2pCrypto.ecdhSharedSecret(senderPrivate, receiverPublic)
    assertEquals("69d220c6ab7e6194927a8ca5da112e573c08dfccb743d3f7f76900484511feb5", hex(shared))
    assertArrayEquals(shared, P2pCrypto.ecdhSharedSecret(receiverPrivate, senderPublic))
    assertEquals("eaea433a94db76492e5f51cfe7743149f9cbab7f20e9f45f602072787b85ebbe", hex(P2pCrypto.derivePairKey(Vectors.SID, shared)))

    assertEquals("692754", P2p.verificationCode(Vectors.SID, Vectors.SENDER_PUB, Vectors.RECEIVER_PUB))
    assertNotEquals("692754", P2p.verificationCode(Vectors.SID, Vectors.RECEIVER_PUB, Vectors.SENDER_PUB))
    assertEquals("2MawxwRPq7v-bDBSn96iYvNaZrtFTNMjU1Px3TtaSTE", P2p.publicKeyCommitment(Vectors.RECEIVER_PUB))
    assertEquals("hat-fb33595c", P2p.sessionCodeServiceName("48271935"))
    assertNotEquals("hat-fb33595c", P2p.sessionCodeServiceName("48271936"))
  }

  @Test fun sealsTheSessionKeyForAnApprovedReceiver() {
    val pairKey = P2pCrypto.derivePairKey(Vectors.SID, ByteArray(32) { 5 })
    val sealed = P2pCrypto.sealSessionKey(pairKey, Vectors.SID, "req1", Vectors.keyBytes)
    assertArrayEquals(Vectors.keyBytes, P2pCrypto.openSessionKey(pairKey, Vectors.SID, "req1", sealed))
    // Bound to the request it was made for.
    assertEquals("decrypt_failed", assertThrows(P2pError::class.java) { P2pCrypto.openSessionKey(pairKey, Vectors.SID, "req2", sealed) }.code)
    assertEquals("invalid_payload", assertThrows(P2pError::class.java) { P2pCrypto.openSessionKey(pairKey, Vectors.SID, "req1", "AAAA") }.code)
  }

  @Test fun generatedKeyPairsAgree() {
    val a = P2pCrypto.generateKeyPair()
    val b = P2pCrypto.generateKeyPair()
    val aPublic = P2pCrypto.encodePublicKey(a.public)
    assertEquals(65, aPublic.size)
    assertEquals(0x04.toByte(), aPublic[0])
    val s1 = P2pCrypto.ecdhSharedSecret(a.private, P2pCrypto.decodePublicKey(P2pCrypto.encodePublicKey(b.public)))
    val s2 = P2pCrypto.ecdhSharedSecret(b.private, P2pCrypto.decodePublicKey(aPublic))
    assertArrayEquals(s1, s2)
  }

  @Test fun refusesPointsThatAreNotOnTheCurve() {
    val good = Base64Url.decode(Vectors.SENDER_PUB)!!
    val offCurve = good.copyOf().also { it[64] = (it[64].toInt() xor 1).toByte() }
    assertEquals("invalid_payload", assertThrows(P2pError::class.java) { P2pCrypto.decodePublicKey(offCurve) }.code)
    assertEquals("invalid_payload", assertThrows(P2pError::class.java) { P2pCrypto.decodePublicKey(good.copyOf(64)) }.code)
    assertEquals("invalid_payload", assertThrows(P2pError::class.java) { P2pCrypto.decodePublicKey(ByteArray(65)) }.code)
  }

  @Test fun sealedJsonIsOneChunkBoundToItsRequest() {
    val metaKey = P2pCrypto.deriveMetaKey(Vectors.SID, Vectors.keyBytes)
    val sealed = P2pCrypto.sealJson(metaKey, "s2r", "GET", "/manifest", """{"a":1}""".toByteArray())
    assertEquals(7 + 16, sealed.body.size)
    assertEquals(16, sealed.nonceHeader.length)
    assertEquals("""{"a":1}""", String(P2pCrypto.openJson(metaKey, "s2r", "GET", "/manifest", sealed.nonceHeader, sealed.body)))
    // An answer to one request is not accepted as an answer to another, nor as a request.
    for ((direction, method, path) in listOf(Triple("s2r", "GET", "/status"), Triple("r2s", "GET", "/manifest"), Triple("s2r", "POST", "/manifest"))) {
      assertEquals("decrypt_failed", assertThrows(P2pError::class.java) { P2pCrypto.openJson(metaKey, direction, method, path, sealed.nonceHeader, sealed.body) }.code)
    }
    assertEquals("invalid_payload", assertThrows(P2pError::class.java) { P2pCrypto.openJson(metaKey, "s2r", "GET", "/manifest", null, sealed.body) }.code)
    assertEquals("invalid_payload", assertThrows(P2pError::class.java) { P2pCrypto.openJson(metaKey, "s2r", "GET", "/manifest", "short", sealed.body) }.code)
  }
}
