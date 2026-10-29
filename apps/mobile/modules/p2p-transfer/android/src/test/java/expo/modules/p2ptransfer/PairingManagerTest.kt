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
    var connected = false

    override fun isReceiverConnected() = connected

    override fun onJoinRequest(requestId: String, deviceName: String, verificationCode: String) {
      requests.add(Triple(requestId, deviceName, verificationCode))
    }

    override fun onRequestCleared(requestId: String) {
      cleared.add(requestId)
    }
  }

  private val now = AtomicLong(1_000_000)
  private val listener = Recorder()
  private val manager = PairingManager(Vectors.SID, Vectors.keyBytes, { now.get() }, P2p.random, listener)

  private class Receiver {
    val pair = P2pCrypto.generateKeyPair()
    val publicKey = Base64Url.encode(P2pCrypto.encodePublicKey(pair.public))
    val clientId = Base64Url.encode(P2p.randomBytes(16))
  }

  private fun startRequest(receiver: Receiver, name: String = "Bob's phone", commit: String = P2p.publicKeyCommitment(receiver.publicKey), from: String = ""): Map<String, Any?> =
    manager.createRequest(
      mapOf("v" to 1L, "sid" to Vectors.SID, "name" to name, "clientId" to receiver.clientId, "commit" to commit),
      from,
    )

  /** A receiver that goes all the way to waiting for the user; returns its request id. */
  private fun reveal(receiver: Receiver = Receiver(), from: String = ""): String {
    val id = startRequest(receiver, from = from)["requestId"] as String
    manager.submitKey(id, mapOf("receiverPublicKey" to receiver.publicKey), from)
    return id
  }

  private fun code(block: () -> Unit) = assertThrows(P2pError::class.java) { block() }.code

  @Test fun approvesAndSealsTheSessionKeyUnderTheEcdhKey() {
    val receiver = Receiver()
    val answer = startRequest(receiver)
    val requestId = answer["requestId"] as String
    assertNull("the sender's name is not for strangers", answer["senderName"])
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

  @Test fun oneApprovalIsOnScreenAndOthersWaitBehindItWithoutBeingTurnedAway() {
    val first = reveal(from = "10.0.0.1")
    val second = reveal(from = "10.0.0.2")
    // The user sees one request; the other did not get `busy`, it waits its turn.
    assertEquals(listOf(first), listener.requests.map { it.first })
    assertEquals("pending", manager.poll(second, 0, "10.0.0.2")["state"])
    assertEquals("not_found", code { manager.approve(second, true) }) // not on screen yet
    manager.approve(first, false)
    assertEquals(listOf(first), listener.cleared)
    assertEquals(listOf(first, second), listener.requests.map { it.first })
    manager.approve(second, true)
    assertEquals("approved", manager.poll(second, 0, "10.0.0.2")["state"])
  }

  @Test fun aWaitingRequestTakesOverWhenTheOneOnScreenExpires() {
    val first = reveal(from = "10.0.0.1")
    now.addAndGet(60_000)
    val second = reveal(from = "10.0.0.2")
    now.addAndGet(P2p.JOIN_APPROVAL_TIMEOUT_MS - 60_000)
    manager.tick()
    assertEquals(listOf(first), listener.cleared)
    assertEquals("expired", manager.poll(first, 0, "10.0.0.1")["state"])
    assertEquals(second, listener.requests.last().first)
    assertEquals("pending", manager.poll(second, 0, "10.0.0.2")["state"])
  }

  @Test fun anotherAddressesUnfinishedRequestNeverBlocksANewOne() {
    startRequest(Receiver(), from = "10.0.0.1") // asked, never revealed
    reveal(from = "10.0.0.2") // on screen
    val late = reveal(from = "10.0.0.3")
    assertEquals("pending", manager.poll(late, 0, "10.0.0.3")["state"])
    assertEquals(1, listener.requests.size)
  }

  @Test fun theWaitingLineIsShortAndTheNewestPushesTheOldestOut() {
    val onScreen = reveal(from = "10.0.0.1")
    val waiting = (2..(1 + PairingManager.MAX_QUEUED + 1)).map { reveal(from = "10.0.0.$it") }
    // MAX_QUEUED wait; the oldest of one more than that is out and its receiver is told.
    assertEquals("expired", manager.poll(waiting.first(), 0, "10.0.0.2")["state"])
    for ((i, id) in waiting.drop(1).withIndex()) assertEquals("pending", manager.poll(id, 0, "10.0.0.${i + 3}")["state"])
    assertEquals(listOf(onScreen), listener.requests.map { it.first })
  }

  @Test fun anAddressHasOneLiveRequestAndANewTryReplacesTheOld() {
    val first = reveal(from = "10.0.0.1")
    val again = reveal(from = "10.0.0.1")
    assertEquals(listOf(first), listener.cleared)
    assertEquals("expired", manager.poll(first, 0, "10.0.0.1")["state"])
    assertEquals(again, listener.requests.last().first)
  }

  @Test fun rateLimitsArePerAddress() {
    repeat(P2p.PAIR_RATE_PER_MINUTE) { startRequest(Receiver(), from = "10.0.0.1") }
    assertEquals("busy", code { startRequest(Receiver(), from = "10.0.0.1") })
    // A stranger who exhausted his own allowance does not use up anybody else's.
    startRequest(Receiver(), from = "10.0.0.2")
    now.addAndGet(60_000)
    startRequest(Receiver(), from = "10.0.0.1") // the window moved on
  }

  @Test fun onlyRequestsThatRevealAMatchingKeyCountTowardTheSessionCap() {
    // Plenty of requests that never reveal anything (or reveal the wrong key) cost nothing against the cap.
    repeat(PairingManager.MAX_AWAITING * 2) { startRequest(Receiver(), from = "10.1.0.$it") }
    val attacker = Receiver()
    repeat(5) {
      val id = startRequest(Receiver(), from = "10.2.0.$it")["requestId"] as String
      assertEquals("invalid_payload", code { manager.submitKey(id, mapOf("receiverPublicKey" to attacker.publicKey), "10.2.0.$it") })
    }
    // The cap is spent by requests that proved they hold the key they committed to.
    repeat(P2p.PAIR_MAX_PER_SESSION) {
      val id = reveal(from = "10.3.0.$it")
      if (manager.pendingRequestId() == id) manager.approve(id, false)
    }
    val receiver = Receiver()
    val id = startRequest(receiver, from = "10.4.0.1")["requestId"] as String
    assertEquals("busy", code { manager.submitKey(id, mapOf("receiverPublicKey" to receiver.publicKey), "10.4.0.1") })
  }

  @Test fun theOldestUnfinishedRequestsAreDroppedBeyondTheLimitInsteadOfTurningAnyoneAway() {
    val first = startRequest(Receiver(), from = "10.0.0.1")["requestId"] as String
    repeat(PairingManager.MAX_AWAITING) { startRequest(Receiver(), from = "10.9.0.$it") }
    assertEquals("expired", manager.poll(first, 0, "10.0.0.1")["state"])
  }

  @Test fun noOneCanPairWhileAReceiverIsConnected() {
    listener.connected = true
    assertEquals("busy", code { startRequest(Receiver()) })
    listener.connected = false
    val receiver = Receiver()
    val id = startRequest(receiver)["requestId"] as String
    listener.connected = true
    assertEquals("busy", code { manager.submitKey(id, mapOf("receiverPublicKey" to receiver.publicKey)) })
    assertEquals(0, listener.requests.size)
    assertEquals(0, listener.cleared.size)
  }

  @Test fun aRequestBelongsToTheAddressThatMadeIt() {
    val receiver = Receiver()
    val id = startRequest(receiver, from = "10.0.0.1")["requestId"] as String
    assertEquals("not_found", code { manager.submitKey(id, mapOf("receiverPublicKey" to receiver.publicKey), "10.0.0.9") })
    assertEquals("not_found", code { manager.poll(id, 0, "10.0.0.9") })
    manager.submitKey(id, mapOf("receiverPublicKey" to receiver.publicKey), "10.0.0.1")
    assertEquals("pending", manager.poll(id, 0, "10.0.0.1")["state"])
  }

  @Test fun aReceiverThatConnectsAnotherWayEndsTheRequestsThatStillWait() {
    val first = reveal(from = "10.0.0.1")
    val second = reveal(from = "10.0.0.2")
    listener.connected = true
    manager.expireLive()
    assertEquals(listOf(first), listener.cleared)
    assertEquals("expired", manager.poll(first, 0, "10.0.0.1")["state"])
    assertEquals("expired", manager.poll(second, 0, "10.0.0.2")["state"])
    assertEquals(listOf(first), listener.requests.map { it.first })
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
