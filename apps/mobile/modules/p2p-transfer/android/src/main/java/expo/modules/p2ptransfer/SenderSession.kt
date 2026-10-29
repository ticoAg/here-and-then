package expo.modules.p2ptransfer

import java.io.File
import java.security.SecureRandom

/**
 * The sender's session (docs/tech-stack.md 7.5): the HTTP endpoints, the pairing, the manifest,
 * the prepare-ahead pipeline and the lifecycle. It owns no sockets, hotspot or NSD record; the
 * runtime (`SenderRuntime`) wires those around it. Everything here runs in plain JVM unit tests.
 */
class SenderSession(
  private val config: Config,
  private val preparer: ItemPreparer,
  private val tempDir: File,
  /** Events for JavaScript, as the maps of `P2pEvent`. */
  private val emit: (Map<String, Any?>) -> Unit,
  /** Called once, outside any lock, when the session is over: stop the server, the hotspot, the locks. */
  private val onEnded: (reason: String) -> Unit,
  private val clock: () -> Long = System::currentTimeMillis,
  private val rng: SecureRandom = P2p.random,
  private val log: P2pLogger = NO_LOG,
) : PairingManager.Listener {
  class Config(
    val sessionId: String,
    /** The 32 session key bytes. */
    val key: ByteArray,
    val senderName: String,
    val mode: String,
    /** The session code can be used (LAN mode with the NSD record registered). */
    val codeUsable: Boolean,
    val idleTimeoutMs: Long = P2p.IDLE_TIMEOUT_MS,
  )

  private val monitor = Monitor()
  private val authToken = P2pCrypto.deriveAuthToken(config.sessionId, config.key).toByteArray()
  private val metaKey = P2pCrypto.deriveMetaKey(config.sessionId, config.key)
  private val pairing = PairingManager(config.sessionId, config.key.copyOf(), clock, rng, this)

  // Everything below is guarded by `monitor`.
  private var ended = false
  private var state = "waiting"
  private var lastActivity = clock()
  private var sources: List<SourceItem> = emptyList()
  private var sourceIds: Set<String> = emptySet()
  private var quality = "original"
  private var metadata = false
  private var manifestSet = false
  private var firstFileTaken = false
  private var generation = 0
  private var nextIndex = 0
  private var dropped = 0
  private val prepared = ArrayList<PreparedItem>()
  private val preparedById = HashMap<String, PreparedItem>()
  private val settled = HashSet<String>()
  /** Items that could not be prepared (their source is unreadable). */
  private val failed = HashSet<String>()

  /**
   * Items the receiver gave up on. They are *not* settled: the prepared file stays, so the same
   * receiver can ask for them again after it joins anew; they only count as resolved for `done`.
   */
  private val receiverFailed = HashSet<String>()
  private val served = HashSet<String>()
  private var servedBytes = 0L
  private var preparedBytes = 0L
  private var currentId: String? = null
  private var currentDone = 0L
  private var currentBytes = 0L
  private var peerClientId: String? = null
  private var peerName: String? = null
  private var peerLastSeen = 0L
  private var lastProgressAt = 0L
  private var prepareThread: Thread? = null

  val idleDeadline: Long get() = monitor.sync { lastActivity + config.idleTimeoutMs }

  val isEnded: Boolean get() = monitor.sync { ended }

  // ---- lifecycle -----------------------------------------------------------------------------

  /** `setManifest`: sets or, before the first file has been taken, replaces the photos on offer. */
  fun setManifest(quality: String, items: List<SourceItem>) {
    if (items.size > P2p.MAX_ITEMS) throw P2pError("too_many_items", "At most ${P2p.MAX_ITEMS} photos per session")
    val stale = ArrayList<PreparedItem>()
    monitor.sync {
      if (ended) throw P2pError("session_ended", "Session ended")
      if (firstFileTaken) throw P2pError("busy", "A file has already been served")
      stale.addAll(prepared)
      generation++
      this.quality = quality
      sources = items
      sourceIds = items.mapTo(HashSet()) { it.id }
      metadata = items.any { it.metadata == "write" }
      manifestSet = true
      nextIndex = 0
      dropped = 0
      prepared.clear()
      preparedById.clear()
      settled.clear()
      failed.clear()
      receiverFailed.clear()
      served.clear()
      servedBytes = 0
      preparedBytes = 0
      currentId = null
      monitor.signalAll()
    }
    stale.forEach { it.tempFile?.delete() }
    startPreparing()
    emitProgress(force = true)
  }

  fun approveJoin(requestId: String, allow: Boolean) {
    // The sender's user is at the screen: that is activity (an unauthenticated stranger's call is not).
    monitor.sync { if (!ended) lastActivity = clock() }
    pairing.approve(requestId, allow)
  }

  /** Something outside the protocol went wrong on one of the session's threads: tell JavaScript and end. */
  fun fail(error: Throwable) {
    if (isEnded) return
    emit(mapOf("type" to "error", "code" to "internal", "message" to (error.message ?: error.javaClass.simpleName), "fatal" to true))
    end("error")
  }

  /** Called about once a second: the idle timeout, a receiver that went quiet, a join request nobody answered. */
  fun tick() {
    var idle = false
    var staleName: String? = null
    var staleFired = false
    var stateNow = "waiting"
    monitor.sync {
      if (ended) return
      val now = clock()
      if (now - lastActivity >= config.idleTimeoutMs) {
        idle = true
      } else if (peerClientId != null && now - peerLastSeen >= P2p.PEER_STALE_MS) {
        staleName = peerName
        staleFired = true
        peerClientId = null
        peerName = null
        if (state == "connected" || state == "transferring") state = "waiting"
        stateNow = state
      }
    }
    if (idle) {
      end("idle")
      return
    }
    if (staleFired) {
      emit(mapOf("type" to "peer", "connected" to false, "name" to staleName))
      emit(mapOf("type" to "state", "role" to "sender", "state" to stateNow))
    }
    pairing.tick()
  }

  /** Ends the session: wakes waiters, deletes prepared files, forgets keys. Idempotent. */
  fun end(reason: String) {
    val files = ArrayList<PreparedItem>()
    monitor.sync {
      if (ended) return
      ended = true
      state = "ended"
      generation++
      files.addAll(prepared)
      prepared.clear()
      preparedById.clear()
      monitor.signalAll()
    }
    pairing.wipe()
    files.forEach { it.tempFile?.delete() }
    tempDir.listFiles()?.forEach { it.delete() }
    config.key.fill(0)
    metaKey.fill(0)
    emit(mapOf("type" to "state", "role" to "sender", "state" to "ended"))
    emit(mapOf("type" to "ended", "role" to "sender", "reason" to reason))
    onEnded(reason)
  }

  // ---- pairing events ------------------------------------------------------------------------

  override fun onJoinRequest(requestId: String, deviceName: String, verificationCode: String) {
    // `pairing` is a state of its own only while nothing else is going on: a request that arrives
    // while files move (or a receiver is connected) must not turn the sender's screen around.
    val entered = monitor.sync {
      if (ended) return
      if (state == "waiting") {
        state = "pairing"
        true
      } else {
        false
      }
    }
    emit(mapOf("type" to "joinRequest", "requestId" to requestId, "deviceName" to deviceName, "verificationCode" to verificationCode))
    if (entered) emit(mapOf("type" to "state", "role" to "sender", "state" to "pairing"))
  }

  override fun onRequestCleared(requestId: String) {
    // Whatever the state really is goes out, so a screen that showed the request can let it go.
    val now = monitor.sync {
      if (ended) return
      if (state == "pairing") state = if (peerClientId != null) "connected" else "waiting"
      state
    }
    emit(mapOf("type" to "state", "role" to "sender", "state" to now))
  }

  override fun isReceiverConnected(): Boolean = monitor.sync { peerClientId != null }

  // ---- prepare pipeline ----------------------------------------------------------------------

  private fun startPreparing() {
    val gen = monitor.sync { generation }
    val thread = P2pThreads.newThread("p2p-prepare", log, ::fail) { prepareLoop(gen) }
    monitor.sync { prepareThread = thread }
    thread.start()
  }

  private fun prepareLoop(gen: Int) {
    while (true) {
      val item = monitor.sync {
        while (true) {
          if (ended || generation != gen) return
          if (nextIndex >= sources.size) {
            checkDone()
            return
          }
          // At most P2P_PREPARE_AHEAD prepared items that the receiver has not acknowledged yet.
          if (prepared.count { it.manifest.id !in settled && it.manifest.id !in receiverFailed } < P2p.PREPARE_AHEAD) break
          monitor.await(1_000)
        }
        sources[nextIndex]
      }
      var result: PreparedItem? = null
      var failure: String? = null
      try {
        result = preparer.prepare(item, quality, tempDir)
      } catch (e: P2pError) {
        failure = e.code
      } catch (e: OutOfMemoryError) {
        failure = "internal"
      } catch (e: Exception) {
        // An IOException or a bug in the preparer is one photo that cannot be offered, not the end of the app.
        log("Preparing ${item.id} failed: ${e.javaClass.simpleName}", e)
        failure = "source_unavailable"
      }
      var failedItem: String? = null
      monitor.sync {
        if (ended || generation != gen) {
          result?.tempFile?.delete()
          return
        }
        nextIndex++
        if (result != null) {
          prepared.add(result)
          preparedById[result.manifest.id] = result
          preparedBytes += result.manifest.bytes
        } else {
          dropped++
          failed.add(item.id)
          failedItem = item.id
        }
        monitor.signalAll()
        checkDone()
      }
      if (failedItem != null) {
        emit(mapOf("type" to "fileFailed", "itemId" to failedItem, "code" to (failure ?: "source_unavailable")))
      }
      emitProgress(force = failedItem != null)
    }
  }

  /** Under the lock: every item is prepared and settled. */
  private fun checkDone() {
    if (!manifestSet || ended || nextIndex < sources.size) return
    if (settled.size + receiverFailed.size >= prepared.size && peerClientId != null && state != "done") {
      state = "done"
      emit(mapOf("type" to "state", "role" to "sender", "state" to "done"))
    }
  }

  // ---- progress ------------------------------------------------------------------------------

  private fun emitProgress(force: Boolean) {
    val event = monitor.sync {
      if (ended) return
      val now = clock()
      if (!force && now - lastProgressAt < 250) return
      lastProgressAt = now
      val current = currentId?.let { mapOf("id" to it, "bytesDone" to currentDone, "bytes" to currentBytes) }
      mapOf(
        "type" to "progress",
        "progress" to mapOf(
          "role" to "sender",
          "itemsTotal" to (sources.size - dropped),
          "itemsDone" to served.size,
          "itemsFailed" to dropped + receiverFailed.size,
          "bytesDone" to servedBytes + (if (currentId != null) currentDone else 0L),
          "bytesTotal" to preparedBytes,
          "current" to current,
        ),
      )
    }
    emit(event)
  }

  // ---- HTTP ----------------------------------------------------------------------------------

  /** Answers one request. Never throws: errors become `{ "error": code }`. */
  fun handle(request: Http.Request): Http.Response = try {
    route(request)
  } catch (e: P2pError) {
    Http.errorResponse(e.code)
  } catch (e: Exception) {
    log("Handling ${request.method} ${request.path} failed: ${e.javaClass.simpleName}", e)
    Http.errorResponse("internal")
  }

  private val pairItem = Regex("^/pair/([A-Za-z0-9_-]{1,64})$")
  private val pairKey = Regex("^/pair/([A-Za-z0-9_-]{1,64})/key$")
  private val fileItem = Regex("^/files/([A-Za-z0-9_-]{1,64})$")

  private fun route(request: Http.Request): Http.Response {
    monitor.sync { if (ended) throw P2pError("session_ended", "Session ended") }
    val method = request.method
    val path = request.path
    // Pairing is the only unauthenticated part; it exists in LAN mode only (the code is a LAN feature).
    if (method == "POST" && path == "/pair") return plainJson(pair { pairing.createRequest(parseBody(request), request.remote) })
    pairKey.matchEntire(path)?.let { m ->
      if (method != "POST") throw P2pError("invalid_payload", "POST expected")
      return plainJson(pair { pairing.submitKey(m.groupValues[1], parseBody(request), request.remote) })
    }
    pairItem.matchEntire(path)?.let { m ->
      if (method != "GET") throw P2pError("invalid_payload", "GET expected")
      val wait = request.query["wait"] == "1"
      return plainJson(pair { pairing.poll(m.groupValues[1], if (wait) P2p.LONG_POLL_MS else 0, request.remote) })
    }

    authenticate(request)
    return when {
      method == "POST" && path == "/join" -> join(request)
      method == "GET" && path == "/status" -> status(request)
      method == "GET" && path == "/manifest" -> manifest(request)
      method == "POST" && path == "/ack" -> ack(request)
      method == "GET" && fileItem.matches(path) -> file(request, fileItem.matchEntire(path)!!.groupValues[1])
      else -> throw P2pError("not_found", "No such endpoint")
    }
  }

  private fun <T> pair(block: () -> T): T {
    if (!config.codeUsable) throw P2pError("not_found", "This session cannot be joined with a code")
    return block()
  }

  private fun parseBody(request: Http.Request): Map<String, Any?> =
    Json.parseObject(request.body) ?: throw P2pError("invalid_payload", "Expected a JSON object")

  private fun plainJson(map: Map<String, Any?>): Http.Response =
    Http.Response(200, mapOf("Content-Type" to "application/json"), Json.writeBytes(map))

  /** Whether the request carries the session's token. No side effects (the HTTP server asks before it routes). */
  fun isAuthorized(request: Http.Request): Boolean {
    val header = request.header("authorization") ?: return false
    if (!header.startsWith("Bearer ")) return false
    return P2pCrypto.constantTimeEquals(header.substring(7).toByteArray(), authToken)
  }

  /** Only a request that proves the session key counts as activity: a stranger cannot keep the session alive. */
  private fun authenticate(request: Http.Request) {
    if (request.header("authorization") == null) throw P2pError("unauthorized", "Missing Authorization")
    if (!isAuthorized(request)) throw P2pError("unauthorized", "Wrong token")
    monitor.sync {
      val now = clock()
      lastActivity = now
      if (peerClientId != null) peerLastSeen = now
    }
  }

  private fun sealedBody(request: Http.Request): Map<String, Any?> {
    val plain = try {
      P2pCrypto.openJson(metaKey, "r2s", request.method, request.path, request.header("x-hat-nonce"), request.body)
    } catch (e: P2pError) {
      // A body that does not open under this request's additional data is a malformed request, not a server fault.
      throw P2pError("invalid_payload", e.message)
    }
    return Json.parseObject(plain) ?: throw P2pError("invalid_payload", "Expected a JSON object")
  }

  private fun sealedResponse(request: Http.Request, body: Map<String, Any?>): Http.Response {
    val sealed = P2pCrypto.sealJson(metaKey, "s2r", request.method, request.path, Json.writeBytes(body), rng)
    return Http.Response(
      200,
      mapOf("Content-Type" to "application/octet-stream", "X-HAT-Nonce" to sealed.nonceHeader),
      sealed.body,
    )
  }

  private fun join(request: Http.Request): Http.Response {
    val body = sealedBody(request)
    val clientId = JsonFields.string(body, "clientId")
    if (JsonFields.long(body, "v") != P2p.PROTOCOL_VERSION.toLong()) throw P2pError("version_unsupported", "Unsupported version")
    if (!P2p.isClientId(clientId)) throw P2pError("invalid_payload", "Malformed clientId")
    val name = P2p.sanitizeName(JsonFields.string(body, "name").orEmpty()).ifEmpty { "Phone" }
    var announce = false
    val answer = monitor.sync {
      if (!manifestSet) throw P2pError("not_ready", "The photos are not set yet")
      val now = clock()
      val other = peerClientId
      if (other != null && other != clientId && now - peerLastSeen < P2p.PEER_STALE_MS) {
        throw P2pError("busy", "Another device is receiving")
      }
      if (other != clientId) {
        announce = true
        if (state == "waiting" || state == "pairing") state = "connected"
      }
      peerClientId = clientId
      peerName = name
      peerLastSeen = now
      linkedMapOf(
        "senderName" to config.senderName,
        "quality" to quality,
        "metadata" to metadata,
        "total" to (sources.size - dropped),
        "ready" to prepared.size,
      )
    }
    if (announce) {
      // A join request that still waits for the user is moot now: a receiver is here.
      pairing.expireLive()
      emit(mapOf("type" to "peer", "connected" to true, "name" to name))
      emit(mapOf("type" to "state", "role" to "sender", "state" to "connected"))
    }
    return sealedResponse(request, answer)
  }

  private fun status(request: Http.Request): Http.Response {
    val answer = monitor.sync {
      val total = sources.size - dropped
      val done = manifestSet && nextIndex >= sources.size && settled.size + receiverFailed.size >= prepared.size && peerClientId != null
      linkedMapOf(
        "state" to when {
          done -> "done"
          peerClientId != null -> "active"
          else -> "waiting"
        },
        "total" to total,
        "ready" to prepared.size,
        "settled" to settled.size,
      )
    }
    return sealedResponse(request, answer)
  }

  private fun manifest(request: Http.Request): Http.Response {
    val from = request.query["from"]?.let { text ->
      if (!Regex("^\\d{1,5}$").matches(text)) throw P2pError("invalid_payload", "Bad from")
      text.toInt()
    } ?: 0
    val wait = request.query["wait"] == "1"
    val page = monitor.sync {
      if (!manifestSet) throw P2pError("not_ready", "The photos are not set yet")
      val deadline = System.nanoTime() + P2p.LONG_POLL_MS * 1_000_000
      while (wait && !ended && prepared.size <= from && nextIndex < sources.size) {
        val leftMs = (deadline - System.nanoTime()) / 1_000_000
        if (leftMs <= 0) break
        monitor.await(minOf(leftMs, 1_000))
        lastActivity = clock()
        if (peerClientId != null) peerLastSeen = lastActivity
      }
      if (ended) throw P2pError("session_ended", "Session ended")
      val total = sources.size - dropped
      if (from > total) throw P2pError("invalid_payload", "from is past the end")
      pageOf(from, total)
    }
    return sealedResponse(request, page.toJson())
  }

  /** Under the lock. A page of at most 50 items that also fits in one sealed chunk. */
  private fun pageOf(from: Int, total: Int): ManifestPage {
    var count = minOf(P2p.MANIFEST_PAGE_ITEMS, maxOf(0, prepared.size - from))
    while (true) {
      val page = ManifestPage(
        sessionId = config.sessionId,
        sender = config.senderName,
        quality = quality,
        metadata = metadata,
        total = total,
        from = from,
        ready = prepared.size,
        items = prepared.subList(from.coerceAtMost(prepared.size), (from + count).coerceAtMost(prepared.size)).map { it.manifest },
      )
      if (count <= 1 || Json.writeBytes(page.toJson()).size <= P2p.CHUNK_BYTES) return page
      count = count / 2
    }
  }

  private fun file(request: Http.Request, id: String): Http.Response {
    val item = monitor.sync {
      val found = preparedById[id]
      when {
        found != null && id !in settled -> found
        id in sourceIds && found == null && id !in failed -> throw P2pError("not_ready", "Not prepared yet")
        else -> throw P2pError("not_found", "No such item")
      }
    }
    val manifest = item.manifest
    val wire = P2p.wireBytes(manifest.bytes)
    val rangeHeader = request.header("range")
    val range = P2p.parseRange(rangeHeader, wire) ?: throw P2pError("range_invalid", "Range must start at a chunk boundary")
    val moved = monitor.sync {
      firstFileTaken = true
      // `done` too: a receiver that comes back for the files it gave up on starts moving files again.
      val before = state
      if (state == "connected" || state == "waiting" || state == "pairing" || state == "done") state = "transferring"
      state != before
    }
    if (moved) emit(mapOf("type" to "state", "role" to "sender", "state" to "transferring"))

    val fileKey = P2pCrypto.deriveFileKey(config.sessionId, config.key, id)
    val nonceBase = Base64Url.decode(manifest.nonce)!!
    val length = range.last - range.first + 1
    val headers = LinkedHashMap<String, String>()
    headers["Content-Type"] = "application/octet-stream"
    headers["Accept-Ranges"] = "bytes"
    if (rangeHeader != null) headers["Content-Range"] = "bytes ${range.first}-${range.last}/$wire"
    return Http.Response(
      status = if (rangeHeader != null) 206 else 200,
      headers = headers,
      contentLength = length,
      stream = { out ->
        monitor.sync {
          currentId = id
          currentDone = minOf(manifest.bytes, range.first / P2p.WIRE_CHUNK_BYTES * P2p.CHUNK_BYTES.toLong())
          currentBytes = manifest.bytes
        }
        try {
          Chunks.writeSealedRange(out, item.source, fileKey, nonceBase, id, range.first, range.last) { plainDone ->
            monitor.sync {
              currentDone = plainDone
              lastActivity = clock()
              if (peerClientId != null) peerLastSeen = lastActivity
            }
            emitProgress(force = false)
          }
          out.flush()
          if (range.last == wire - 1) {
            monitor.sync {
              if (served.add(id)) servedBytes += manifest.bytes
              if (currentId == id) currentId = null
            }
            emitProgress(force = true)
          }
        } catch (e: P2pError) {
          emit(mapOf("type" to "error", "code" to e.code, "message" to (e.message ?: e.code), "fatal" to false))
          throw e
        } finally {
          fileKey.fill(0)
          monitor.sync { if (currentId == id) currentId = null }
        }
      },
    )
  }

  private fun ack(request: Http.Request): Http.Response {
    val body = sealedBody(request)
    val ids = idList(JsonFields.list(body, "ids") ?: throw P2pError("invalid_payload", "ids expected"))
    val failedIds = idList(JsonFields.list(body, "failed") ?: throw P2pError("invalid_payload", "failed expected"))
    val toDelete = ArrayList<PreparedItem>()
    monitor.sync {
      for (id in ids) {
        val item = preparedById[id] ?: continue
        receiverFailed.remove(id)
        if (settled.add(id)) toDelete.add(item)
      }
      // A file the receiver gave up on stays prepared, so it can be asked for again after a new join.
      for (id in failedIds) if (id in preparedById && id !in settled) receiverFailed.add(id)
      monitor.signalAll()
      checkDone()
    }
    toDelete.forEach { it.tempFile?.delete() }
    emitProgress(force = true)
    return sealedResponse(request, emptyMap())
  }

  private fun idList(raw: List<Any?>): List<String> {
    if (raw.size > P2p.MAX_ITEMS) throw P2pError("invalid_payload", "Too many ids")
    return raw.map { (it as? String)?.takeIf(P2p::isItemId) ?: throw P2pError("invalid_payload", "Malformed item id") }
  }
}
