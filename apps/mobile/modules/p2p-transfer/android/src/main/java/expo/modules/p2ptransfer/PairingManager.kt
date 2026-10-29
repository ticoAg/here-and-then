package expo.modules.p2ptransfer

import java.security.PrivateKey
import java.security.SecureRandom

/**
 * The sender side of the session-code pairing (docs/tech-stack.md 7.5, "配对"): commit, then
 * reveal, then the sender's user approves, then the session key travels sealed under the ECDH
 * key. The 8-digit code never derives a key; the approval and the verification code are what
 * keep a stranger out. One request waits for approval at a time.
 */
class PairingManager(
  private val sessionId: String,
  private val senderName: String,
  /** The session key that an approved request receives (sealed). */
  private val sessionKey: ByteArray,
  private val clock: () -> Long,
  private val rng: SecureRandom = P2p.random,
  private val listener: Listener,
) {
  interface Listener {
    /** A request revealed its key and waits for the sender's user. */
    fun onJoinRequest(requestId: String, deviceName: String, verificationCode: String)

    /** The request that was shown is over (approved, denied or expired). */
    fun onRequestCleared(requestId: String)
  }

  private enum class State { AWAITING_KEY, PENDING, APPROVED, DENIED, EXPIRED }

  private class Request(
    val id: String,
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
  }

  private val monitor = Monitor()
  private val requests = HashMap<String, Request>()
  private val recent = ArrayDeque<Long>()
  private var created = 0
  private var wiped = false

  /** `POST /pair`: answers `{ requestId, senderPublicKey, senderName }`. */
  fun createRequest(body: Map<String, Any?>): Map<String, Any?> {
    val name = JsonFields.string(body, "name")
    val clientId = JsonFields.string(body, "clientId")
    val commit = JsonFields.string(body, "commit")
    if (JsonFields.long(body, "v") != P2p.PROTOCOL_VERSION.toLong()) throw P2pError("version_unsupported", "Unsupported version")
    if (JsonFields.string(body, "sid") != sessionId) throw P2pError("invalid_payload", "Wrong session")
    if (name == null || !P2p.isClientId(clientId) || commit == null || commit.length != Base64Url.length(32) || Base64Url.decode(commit) == null) {
      throw P2pError("invalid_payload", "Malformed pair request")
    }
    val keyPair = P2pCrypto.generateKeyPair()
    return monitor.sync {
      if (wiped) throw P2pError("session_ended", "Session ended")
      val now = clock()
      while (recent.isNotEmpty() && now - recent.first() >= 60_000) recent.removeFirst()
      if (recent.size >= P2p.PAIR_RATE_PER_MINUTE || created >= P2p.PAIR_MAX_PER_SESSION) throw P2pError("busy", "Too many pair requests")
      if (requests.values.any { it.state == State.PENDING }) throw P2pError("busy", "Another device waits for approval")
      recent.addLast(now)
      created++
      val id = Base64Url.encode(P2p.randomBytes(16, rng))
      val request = Request(
        id = id,
        deviceName = P2p.sanitizeName(name).ifEmpty { "Phone" },
        commit = commit,
        privateKey = keyPair.private,
        publicKey = Base64Url.encode(P2pCrypto.encodePublicKey(keyPair.public)),
        createdAt = now,
      )
      requests[id] = request
      linkedMapOf("requestId" to id, "senderPublicKey" to request.publicKey, "senderName" to senderName)
    }
  }

  /** `POST /pair/:id/key`: checks the commitment, derives the code and shows the request to the user. */
  fun submitKey(requestId: String, body: Map<String, Any?>): Map<String, Any?> {
    val receiverKey = JsonFields.string(body, "receiverPublicKey")
    if (!P2p.isP256PublicKey(receiverKey)) throw P2pError("invalid_payload", "Malformed public key")
    val request = monitor.sync {
      val r = requests[requestId] ?: throw P2pError("not_found", "Unknown request")
      if (r.state != State.AWAITING_KEY) throw P2pError("busy", "Key already revealed")
      r
    }
    // The commitment was made before the sender's key was known: a key that does not match it is an attack or a bug.
    val expected = P2p.publicKeyCommitment(receiverKey!!)
    if (!P2pCrypto.constantTimeEquals(expected.toByteArray(), request.commit.toByteArray())) {
      monitor.sync {
        request.state = State.DENIED
        monitor.signalAll()
      }
      throw P2pError("invalid_payload", "The key does not match its commitment")
    }
    val shared = P2pCrypto.ecdhSharedSecret(request.privateKey, P2pCrypto.decodePublicKey(Base64Url.decode(receiverKey)!!))
    val pairKey = P2pCrypto.derivePairKey(sessionId, shared)
    shared.fill(0)
    val code = P2p.verificationCode(sessionId, request.publicKey, receiverKey)
    monitor.sync {
      if (wiped) throw P2pError("session_ended", "Session ended")
      if (request.state != State.AWAITING_KEY) throw P2pError("busy", "Key already revealed")
      if (requests.values.any { it.state == State.PENDING }) throw P2pError("busy", "Another device waits for approval")
      request.pairKey = pairKey
      request.code = code
      request.expiresAt = clock() + P2p.JOIN_APPROVAL_TIMEOUT_MS
      request.state = State.PENDING
    }
    listener.onJoinRequest(requestId, request.deviceName, code)
    return mapOf("state" to "pending")
  }

  /** `GET /pair/:id?wait=1`: `pending` after `waitMs` at the latest, else the decision. */
  fun poll(requestId: String, waitMs: Long): Map<String, Any?> = monitor.sync {
    val request = requests[requestId] ?: throw P2pError("not_found", "Unknown request")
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

  /** The sender's user answered. Throws `not_found` when no such request waits (it may have expired). */
  fun approve(requestId: String, allow: Boolean) {
    var expired = false
    monitor.sync {
      val request = requests[requestId]
      if (request == null || request.state != State.PENDING) throw P2pError("not_found", "No such join request")
      if (clock() >= request.expiresAt) {
        request.state = State.EXPIRED
        expired = true
      } else if (allow) {
        request.sealed = P2pCrypto.sealSessionKey(request.pairKey!!, sessionId, requestId, sessionKey, rng)
        request.state = State.APPROVED
      } else {
        request.state = State.DENIED
      }
      request.pairKey?.fill(0)
      request.pairKey = null
      monitor.signalAll()
    }
    listener.onRequestCleared(requestId)
    if (expired) throw P2pError("not_found", "The join request expired")
  }

  /** Expires requests that waited too long. Called about once a second. */
  fun tick() {
    val cleared = ArrayList<String>()
    monitor.sync {
      val now = clock()
      for (r in requests.values) {
        if (r.state == State.PENDING && now >= r.expiresAt) {
          r.state = State.EXPIRED
          r.pairKey?.fill(0)
          r.pairKey = null
          cleared.add(r.id)
        } else if (r.state == State.AWAITING_KEY && now - r.createdAt > P2p.REQUEST_TIMEOUT_MS) {
          r.state = State.EXPIRED
        }
      }
      if (cleared.isNotEmpty()) monitor.signalAll()
    }
    cleared.forEach { listener.onRequestCleared(it) }
  }

  /** The id of the request the sender's user is looking at, if any. */
  fun pendingRequestId(): String? = monitor.sync { requests.values.firstOrNull { it.state == State.PENDING }?.id }

  /** Forgets every key; waiting polls return. */
  fun wipe() {
    monitor.sync {
      wiped = true
      requests.values.forEach {
        it.pairKey?.fill(0)
        it.pairKey = null
        if (it.state == State.PENDING || it.state == State.AWAITING_KEY) it.state = State.EXPIRED
      }
      monitor.signalAll()
    }
  }
}
