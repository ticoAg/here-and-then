package expo.modules.p2ptransfer

import java.util.concurrent.atomic.AtomicLong
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/** The sender's pairing state machine against a scripted receiver and a fake clock. */
class PairingManagerTest {
  private class Recorder : PairingManager.Listener {
    val requests = ArrayList<Triple<String, String, String>>()
    val cleared = ArrayList<String>()

    override fun onJoinRequest(requestId: String, deviceName: String, verificationCode: String) {
      requests.add(Triple(requestId, deviceName, verificationCode))
    }

    override fun onRequestCleared(requestId: String) {
      cleared.add(requestId)
    }
  }

  private val now = AtomicLong(1_000_000)
  private val listener = Recorder()
  private val manager = PairingManager(Vectors.SID, "Ada", Vectors.keyBytes, { now.get() }, P2p.random, listener)

  private class Receiver {
    val pair = P2pCrypto.generateKeyPair()
    val publicKey = Base64Url.encode(P2pCrypto.encodePublicKey(pair.public))
    val clientId = Base64Url.encode(P2p.randomBytes(16))
  }

  private fun startRequest(receiver: Receiver, name: String = "Bob's phone", commit: String = P2p.publicKeyCommitment(receiver.publicKey)): Map<String, Any?> =
    manager.createRequest(
      mapOf("v" to 1L, "sid" to Vectors.SID, "name" to name, "clientId" to receiver.clientId, "commit" to commit),
    )

  private fun code(block: () -> Unit) = assertThrows(P2pError::class.java) { block() }.code

  @Test fun approvesAndSealsTheSessionKeyUnderTheEcdhKey() {
    val receiver = Receiver()
    val answer = startRequest(receiver)
    val requestId = answer["requestId"] as String
    assertEquals("Ada", answer["senderName"])
    assertEquals("pending", manager.submitKey(requestId, mapOf("receiverPublicKey" to receiver.publicKey))["state"])

    // The sender's user sees the name and the code; the receiver computes the same code.
    val (shownId, shownName, shownCode) = listener.requests.single()
    assertEquals(requestId, shownId)
    assertEquals("Bob's phone", shownName)
    assertEquals(P2p.verificationCode(Vectors.SID, answer["senderPublicKey"] as String, receiver.publicKey), shownCode)
    assertEquals("pending", manager.poll(requestId, 0)["state"])

    manager.approve(requestId, true)
    assertEquals(listOf(requestId), listener.cleared)
    val poll = manager.poll(requestId, 0)
    assertEquals("approved", poll["state"])

    val shared = P2pCrypto.ecdhSharedSecret(receiver.pair.private, P2pCrypto.decodePublicKey(Base64Url.decode(answer["senderPublicKey"] as String)!!))
    val key = P2pCrypto.openSessionKey(P2pCrypto.derivePairKey(Vectors.SID, shared), Vectors.SID, requestId, poll["sealed"] as String)
    assertArrayEquals(Vectors.keyBytes, key)
  }

  @Test fun deniesAndGivesNothing() {
    val receiver = Receiver()
    val requestId = startRequest(receiver)["requestId"] as String
    manager.submitKey(requestId, mapOf("receiverPublicKey" to receiver.publicKey))
    manager.approve(requestId, false)
    val poll = manager.poll(requestId, 0)
    assertEquals("denied", poll["state"])
    assertNull(poll["sealed"])
  }

  @Test fun aKeyThatBreaksItsCommitmentIsRefusedAndNeverShown() {
    val honest = Receiver()
    val attacker = Receiver()
    val requestId = startRequest(honest)["requestId"] as String
    assertEquals("invalid_payload", code { manager.submitKey(requestId, mapOf("receiverPublicKey" to attacker.publicKey)) })
    assertEquals(0, listener.requests.size)
    assertEquals("denied", manager.poll(requestId, 0)["state"])
    // The request is spent: the honest key cannot be tried afterwards.
    assertEquals("busy", code { manager.submitKey(requestId, mapOf("receiverPublicKey" to honest.publicKey)) })
  }

  @Test fun thePendingRequestExpiresAfterTwoMinutes() {
    val receiver = Receiver()
    val requestId = startRequest(receiver)["requestId"] as String
    manager.submitKey(requestId, mapOf("receiverPublicKey" to receiver.publicKey))
    now.addAndGet(P2p.JOIN_APPROVAL_TIMEOUT_MS - 1)
    manager.tick()
    assertEquals("pending", manager.poll(requestId, 0)["state"])
    now.addAndGet(1)
    manager.tick()
    assertEquals(listOf(requestId), listener.cleared)
    assertEquals("expired", manager.poll(requestId, 0)["state"])
    assertEquals("not_found", code { manager.approve(requestId, true) })
  }

  @Test fun approvingAfterTheDeadlineIsTooLate() {
    val receiver = Receiver()
    val requestId = startRequest(receiver)["requestId"] as String
    manager.submitKey(requestId, mapOf("receiverPublicKey" to receiver.publicKey))
    now.addAndGet(P2p.JOIN_APPROVAL_TIMEOUT_MS + 1)
    assertEquals("not_found", code { manager.approve(requestId, true) })
    assertEquals("expired", manager.poll(requestId, 0)["state"])
  }

  @Test fun onlyOneRequestWaitsForApprovalAtATime() {
    val a = Receiver()
    val b = Receiver()
    val first = startRequest(a)["requestId"] as String
    manager.submitKey(first, mapOf("receiverPublicKey" to a.publicKey))
    assertEquals("busy", code { startRequest(b) })
    manager.approve(first, false)
    assertNotNull(startRequest(b)["requestId"])
  }

  @Test fun limitsPairRequestsPerMinuteAndPerSession() {
    repeat(P2p.PAIR_RATE_PER_MINUTE) { startRequest(Receiver()) }
    assertEquals("busy", code { startRequest(Receiver()) })
    now.addAndGet(60_000)
    startRequest(Receiver()) // the window moved on

    // 20 in total, whatever the pace.
    var created = P2p.PAIR_RATE_PER_MINUTE + 1
    while (created < P2p.PAIR_MAX_PER_SESSION) {
      now.addAndGet(60_000)
      startRequest(Receiver())
      created++
    }
    now.addAndGet(60_000)
    assertEquals("busy", code { startRequest(Receiver()) })
  }

  @Test fun checksTheShapeOfEveryField() {
    val receiver = Receiver()
    fun body(patch: Map<String, Any?>) = mapOf<String, Any?>("v" to 1L, "sid" to Vectors.SID, "name" to "n", "clientId" to receiver.clientId, "commit" to P2p.publicKeyCommitment(receiver.publicKey)) + patch
    assertEquals("version_unsupported", code { manager.createRequest(body(mapOf("v" to 2L))) })
    assertEquals("invalid_payload", code { manager.createRequest(body(mapOf("sid" to "AAECAwQFBgcICQoLDA0ODg"))) })
    assertEquals("invalid_payload", code { manager.createRequest(body(mapOf("clientId" to "x"))) })
    assertEquals("invalid_payload", code { manager.createRequest(body(mapOf("commit" to "x"))) })
    assertEquals("invalid_payload", code { manager.createRequest(body(mapOf("name" to null))) })
    val requestId = startRequest(receiver)["requestId"] as String
    assertEquals("invalid_payload", code { manager.submitKey(requestId, mapOf("receiverPublicKey" to "AAAA")) })
    assertEquals("not_found", code { manager.submitKey("nope", mapOf("receiverPublicKey" to receiver.publicKey)) })
    assertEquals("not_found", code { manager.poll("nope", 0) })
  }

  @Test fun theDeviceNameIsCleanedForTheSendersScreen() {
    val receiver = Receiver()
    val requestId = startRequest(receiver, name = "  Evil‮\n  Phone ")["requestId"] as String
    manager.submitKey(requestId, mapOf("receiverPublicKey" to receiver.publicKey))
    assertEquals("Evil Phone", listener.requests.single().second)
  }

  @Test fun aLongPollWakesWhenTheUserAnswers() {
    val receiver = Receiver()
    val requestId = startRequest(receiver)["requestId"] as String
    manager.submitKey(requestId, mapOf("receiverPublicKey" to receiver.publicKey))
    var result: Map<String, Any?>? = null
    val thread = Thread { result = manager.poll(requestId, 10_000) }
    thread.start()
    Thread.sleep(100)
    manager.approve(requestId, true)
    thread.join(5_000)
    assertEquals("approved", result?.get("state"))
  }

  @Test fun wipingEndsWaitingPolls() {
    val receiver = Receiver()
    val requestId = startRequest(receiver)["requestId"] as String
    manager.submitKey(requestId, mapOf("receiverPublicKey" to receiver.publicKey))
    var result: Map<String, Any?>? = null
    val thread = Thread { result = manager.poll(requestId, 10_000) }
    thread.start()
    Thread.sleep(100)
    manager.wipe()
    thread.join(5_000)
    assertEquals("expired", result?.get("state"))
    assertEquals("session_ended", code { startRequest(Receiver()) })
  }
}
