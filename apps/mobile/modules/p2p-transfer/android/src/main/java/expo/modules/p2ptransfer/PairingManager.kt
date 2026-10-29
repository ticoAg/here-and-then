package expo.modules.p2ptransfer

import java.security.PrivateKey
import java.security.SecureRandom

/**
 * The sender side of the session-code pairing (docs/tech-stack.md 7.5, "配对"): commit, then
 * reveal, then the sender's user approves, then the session key travels sealed under the ECDH
 * key. The 8-digit code never derives a key; the approval and the verification code are what
 * keep a stranger out.
 *
 * The endpoints are unauthenticated, so everything here is bounded per address and nobody can
 * lock anybody else out:
 *  - a request that has not revealed its key (AWAITING_KEY) costs nothing but a table entry and
 *    never blocks anything; at most [MAX_AWAITING] exist, the oldest is dropped for a new one;
 *  - an address has one live request: a new one from the same address replaces its earlier one;
 *  - an address may start [P2p.PAIR_RATE_PER_MINUTE] requests a minute;
 *  - only requests that reveal a key matching their commitment count toward the session's
 *    [P2p.PAIR_MAX_PER_SESSION];
 *  - the sender's user sees one approval at a time. Requests that revealed their key while one
 *    is on screen wait behind it (at most [MAX_QUEUED]; a newer one pushes the oldest waiting one
 *    out), each with its own 120 s from its reveal, and none is ever answered `busy` because of
 *    another address's request;
 *  - while a receiver is connected nobody can pair at all (`busy`), and nothing is shown.
 */
class PairingManager(
  private val sessionId: String,
  /** The session key that an approved request receives (sealed). */
  private val sessionKey: ByteArray,
  private val clock: () -> Long,
  private val rng: SecureRandom = P2p.random,
  private val listener: Listener,
) {
  interface Listener {
    /** A request revealed its key and is now the one the sender's user looks at. */
    fun onJoinRequest(requestId: String, deviceName: String, verificationCode: String)

    /** The request that was on screen is over (approved, denied or expired). */
    fun onRequestCleared(requestId: String)

    /** A receiver is connected: no new pairing is accepted and none is shown. */
    fun isReceiverConnected(): Boolean = false
  }

  private enum class State { AWAITING_KEY, PENDING, APPROVED, DENIED, EXPIRED }

  private class Request(
    val id: String,
    val address: String,
    val deviceName: String,
    val commit: String,
    val privateKey: PrivateKey,
    val publicKey: String,
    val createdAt: Long,
  ) {
    var state = State.AWAITING_KEY
    var expiresAt = 0L
    var code = ""
    var pairKey: ByteArray? = null
    var sealed: String? = null

    val live: Boolean get() = state == State.AWAITING_KEY || state == State.PENDING
  }

  private val monitor = Monitor()
  private val requests = LinkedHashMap<String, Request>()
  private val recent = HashMap<String, ArrayDeque<Long>>()

  /** Ids of requests that revealed their key and wait for the user, the one on screen first. */
  private val queue = ArrayDeque<String>()
  private var shown: String? = null
  private var revealed = 0
  private var wiped = false

  /** What to tell the listener once the lock is released. */
  private class Outcome {
    var cleared: String? = null
    var next: Request? = null
  }

  private fun settle(outcome: Outcome) {
    outcome.cleared?.let { listener.onRequestCleared(it) }
    outcome.next?.let { listener.onJoinRequest(it.id, it.deviceName, it.code) }
  }

  /** Under the lock: the request ends and the user's screen moves on to the next one. */
  private fun finish(request: Request, state: State, outcome: Outcome) {
    request.state = state
    request.pairKey?.fill(0)
    request.pairKey = null
    queue.remove(request.id)
    if (shown == request.id) {
      shown = null
      outcome.cleared = request.id
      showNext(outcome)
    }
  }

  /** Under the lock: puts the oldest live waiting request on screen, if the screen is free. */
  private fun showNext(outcome: Outcome) {
    if (shown != null || listener.isReceiverConnected()) return
    while (queue.isNotEmpty()) {
      val request = requests[queue.removeFirst()] ?: continue
      if (request.state != State.PENDING) continue
      shown = request.id
      outcome.next = request
      return
    }
  }

  /** `POST /pair`: answers `{ requestId, senderPublicKey }`. [remote] is the address the call came from. */
  fun createRequest(body: Map<String, Any?>, remote: String = ""): Map<String, Any?> {
    val name = JsonFields.string(body, "name")
    val clientId = JsonFields.string(body, "clientId")
    val commit = JsonFields.string(body, "commit")
    if (JsonFields.long(body, "v") != P2p.PROTOCOL_VERSION.toLong()) throw P2pError("version_unsupported", "Unsupported version")
    if (JsonFields.string(body, "sid") != sessionId) throw P2pError("invalid_payload", "Wrong session")
    if (name == null || !P2p.isClientId(clientId) || commit == null || commit.length != Base64Url.length(32) || Base64Url.decode(commit) == null) {
      throw P2pError("invalid_payload", "Malformed pair request")
    }
    if (listener.isReceiverConnected()) throw P2pError("busy", "A device is already receiving")
    val keyPair = P2pCrypto.generateKeyPair()
    val outcome = Outcome()
    val answer = monitor.sync {
      if (wiped) throw P2pError("session_ended", "Session ended")
      val now = clock()
      val mine = recent.getOrPut(remote) { ArrayDeque() }
      while (mine.isNotEmpty() && now - mine.first() >= 60_000) mine.removeFirst()
      if (mine.size >= P2p.PAIR_RATE_PER_MINUTE) throw P2pError("busy", "Too many pair requests from this device")
      mine.addLast(now)
      // One live request per address: a phone that tries again replaces its own earlier try.
      requests.values.filter { it.address == remote && it.live }.forEach { finish(it, State.EXPIRED, outcome) }
      val awaiting = requests.values.filter { it.state == State.AWAITING_KEY }
      if (awaiting.size >= MAX_AWAITING) awaiting.take(awaiting.size - MAX_AWAITING + 1).forEach { finish(it, State.EXPIRED, outcome) }
      val id = Base64Url.encode(P2p.randomBytes(16, rng))
      val request = Request(
        id = id,
        address = remote,
        deviceName = P2p.sanitizeName(name).ifEmpty { "Phone" },
        commit = commit,
        privateKey = keyPair.private,
        publicKey = Base64Url.encode(P2pCrypto.encodePublicKey(keyPair.public)),
        createdAt = now,
      )
      requests[id] = request
      // The sender's name travels only inside the sealed /join answer: to a stranger this says nothing.
      linkedMapOf("requestId" to id, "senderPublicKey" to request.publicKey)
    }
    settle(outcome)
    return answer
  }

  /** `POST /pair/:id/key`: checks the commitment, derives the code and queues the request for the user. */
  fun submitKey(requestId: String, body: Map<String, Any?>, remote: String = ""): Map<String, Any?> {
    val receiverKey = JsonFields.string(body, "receiverPublicKey")
    if (!P2p.isP256PublicKey(receiverKey)) throw P2pError("invalid_payload", "Malformed public key")
    if (listener.isReceiverConnected()) throw P2pError("busy", "A device is already receiving")
    val request = monitor.sync {
      val r = requests[requestId] ?: throw P2pError("not_found", "Unknown request")
      if (r.address != remote) throw P2pError("not_found", "Unknown request")
      if (r.state != State.AWAITING_KEY) throw P2pError("busy", "Key already revealed")
      r
    }
    // The commitment was made before the sender's key was known: a key that does not match it is an attack or a bug.
    val expected = P2p.publicKeyCommitment(receiverKey!!)
    if (!P2pCrypto.constantTimeEquals(expected.toByteArray(), request.commit.toByteArray())) {
      val outcome = Outcome()
      monitor.sync {
        finish(request, State.DENIED, outcome)
        monitor.signalAll()
      }
      settle(outcome)
      throw P2pError("invalid_payload", "The key does not match its commitment")
    }
    val shared = P2pCrypto.ecdhSharedSecret(request.privateKey, P2pCrypto.decodePublicKey(Base64Url.decode(receiverKey)!!))
    val pairKey = P2pCrypto.derivePairKey(sessionId, shared)
    shared.fill(0)
    val code = P2p.verificationCode(sessionId, request.publicKey, receiverKey)
    val outcome = Outcome()
    monitor.sync {
      if (wiped) throw P2pError("session_ended", "Session ended")
      if (request.state != State.AWAITING_KEY) throw P2pError("busy", "Key already revealed")
      // Only a request that proved it holds the key it committed to counts toward the session's cap.
      if (revealed >= P2p.PAIR_MAX_PER_SESSION) throw P2pError("busy", "Too many pair requests in this session")
      revealed++
      request.pairKey = pairKey
      request.code = code
      request.expiresAt = clock() + P2p.JOIN_APPROVAL_TIMEOUT_MS
      request.state = State.PENDING
      queue.addLast(request.id)
      val waiting = queue.filter { it != shown }
      if (waiting.size > MAX_QUEUED) waiting.take(waiting.size - MAX_QUEUED).forEach { finish(requests.getValue(it), State.EXPIRED, outcome) }
      showNext(outcome)
      monitor.signalAll()
    }
    settle(outcome)
    return mapOf("state" to "pending")
  }

  /** `GET /pair/:id?wait=1`: `pending` after `waitMs` at the latest, else the decision. */
  fun poll(requestId: String, waitMs: Long, remote: String = ""): Map<String, Any?> = monitor.sync {
    val request = requests[requestId] ?: throw P2pError("not_found", "Unknown request")
    if (request.address != remote) throw P2pError("not_found", "Unknown request")
    val deadline = System.nanoTime() + waitMs * 1_000_000
    while ((request.state == State.PENDING || request.state == State.AWAITING_KEY) && !wiped) {
      val leftMs = (deadline - System.nanoTime()) / 1_000_000
      if (leftMs <= 0) break
      monitor.await(minOf(leftMs, 1_000))
    }
    when (request.state) {
      State.APPROVED -> linkedMapOf("state" to "approved", "sealed" to request.sealed)
      State.DENIED -> mapOf("state" to "denied")
      State.EXPIRED -> mapOf("state" to "expired")
      else -> mapOf("state" to "pending")
    }
  }

  /** The sender's user answered. Throws `not_found` when no such request is on screen (it may have expired). */
  fun approve(requestId: String, allow: Boolean) {
    var expired = false
    val outcome = Outcome()
    monitor.sync {
      val request = requests[requestId]
      if (request == null || request.state != State.PENDING || shown != requestId) throw P2pError("not_found", "No such join request")
      if (clock() >= request.expiresAt) {
        expired = true
        finish(request, State.EXPIRED, outcome)
      } else if (allow) {
        request.sealed = P2pCrypto.sealSessionKey(request.pairKey!!, sessionId, requestId, sessionKey, rng)
        finish(request, State.APPROVED, outcome)
      } else {
        finish(request, State.DENIED, outcome)
      }
      monitor.signalAll()
    }
    settle(outcome)
    if (expired) throw P2pError("not_found", "The join request expired")
  }

  /** Expires requests that waited too long and forgets old ones. Called about once a second. */
  fun tick() {
    val outcome = Outcome()
    monitor.sync {
      val now = clock()
      for (r in requests.values.toList()) {
        if (r.state == State.PENDING && now >= r.expiresAt) {
          finish(r, State.EXPIRED, outcome)
        } else if (r.state == State.AWAITING_KEY && now - r.createdAt > P2p.REQUEST_TIMEOUT_MS) {
          finish(r, State.EXPIRED, outcome)
        }
      }
      // A decided request is kept a while for the receiver's last poll, then forgotten.
      requests.values.removeAll { !it.live && now - it.createdAt > FORGET_AFTER_MS }
      recent.values.removeAll { q -> q.all { now - it >= 60_000 } }
      monitor.signalAll()
    }
    settle(outcome)
  }

  /** A receiver connected some other way (the QR): requests that still wait are over, and the screen is told. */
  fun expireLive() {
    val outcome = Outcome()
    monitor.sync {
      requests.values.toList().filter { it.live }.forEach { finish(it, State.EXPIRED, outcome) }
      monitor.signalAll()
    }
    settle(outcome)
  }

  /** The id of the request the sender's user is looking at, if any. */
  fun pendingRequestId(): String? = monitor.sync { shown }

  /** Forgets every key; waiting polls return. */
  fun wipe() {
    monitor.sync {
      wiped = true
      queue.clear()
      shown = null
      requests.values.forEach {
        it.pairKey?.fill(0)
        it.pairKey = null
        if (it.live) it.state = State.EXPIRED
      }
      monitor.signalAll()
    }
  }

  companion object {
    /** Requests that have not revealed their key; beyond this the oldest is dropped. */
    const val MAX_AWAITING = 16

    /** Requests that revealed their key and wait behind the one on screen. */
    const val MAX_QUEUED = 3

    private const val FORGET_AFTER_MS = 10 * 60_000L
  }
}
