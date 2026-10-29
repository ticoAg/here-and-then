package expo.modules.p2ptransfer

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile
import java.security.MessageDigest

/** What `joinWith*` resolves with (`P2pJoinResult`). */
data class JoinResult(val sessionId: String, val mode: String, val senderName: String, val quality: String, val metadata: Boolean, val total: Int) {
  fun toMap(): Map<String, Any?> = linkedMapOf(
    "sessionId" to sessionId,
    "mode" to mode,
    "senderName" to senderName,
    "quality" to quality,
    "metadata" to metadata,
    "total" to total,
  )
}

/** What `download` resolves with (`P2pDownloadSummary`). */
data class DownloadSummary(val received: Int, val failed: List<Pair<String, String>>, val bytes: Long) {
  fun toMap(): Map<String, Any?> = linkedMapOf(
    "received" to received,
    "failed" to failed.map { mapOf("id" to it.first, "code" to it.second) },
    "bytes" to bytes,
  )
}

/**
 * The receiver's side of a session (docs/tech-stack.md 7.5): joining, the code-path pairing,
 * pulling the manifest, downloading with resume, verifying. Pure of Android: the sockets come
 * from the [Http.Client], so the tests run it against a [SenderSession] over loopback.
 */
class ReceiverSession(
  private val sessionId: String,
  private val key: ByteArray,
  private val mode: String,
  private val client: Http.Client,
  private val clientId: String,
  private val deviceName: String,
  private val emit: (Map<String, Any?>) -> Unit,
  private val sleep: (Long) -> Unit = { Thread.sleep(it) },
  private val clock: () -> Long = System::currentTimeMillis,
  /** Free bytes where the files go. */
  private val freeSpace: (File) -> Long = { it.usableSpace },
  private val maxSessionBytes: Long = P2p.MAX_SESSION_BYTES,
  private val diskMarginBytes: Long = P2p.DISK_MARGIN_BYTES,
) {
  private val authHeader = "Bearer " + P2pCrypto.deriveAuthToken(sessionId, key)
  private val metaKey = P2pCrypto.deriveMetaKey(sessionId, key)

  @Volatile private var cancelled = false

  /** Stops whatever is running: sockets close, the running call fails with `cancelled`. */
  fun cancel() {
    cancelled = true
    client.closeAll()
  }

  private fun checkCancelled() {
    if (cancelled) throw P2pError("cancelled", "Cancelled")
  }

  /** Sleeps in slices so that a cancel is noticed. */
  private fun pause(ms: Long) {
    var left = ms
    while (left > 0) {
      checkCancelled()
      val slice = minOf(left, 200)
      sleep(slice)
      left -= slice
    }
    checkCancelled()
  }

  // ---- sealed requests -----------------------------------------------------------------------

  /** A sealed request / answer (everything but the pairing and the file download). */
  private fun sealedCall(method: String, target: String, body: Map<String, Any?>?, longPoll: Boolean = false): Map<String, Any?> {
    checkCancelled()
    val path = target.substringBefore('?')
    val headers = LinkedHashMap<String, String>()
    headers["Authorization"] = authHeader
    var payload: ByteArray? = null
    if (body != null) {
      val sealed = P2pCrypto.sealJson(metaKey, "r2s", method, path, Json.writeBytes(body))
      headers["X-HAT-Nonce"] = sealed.nonceHeader
      headers["Content-Type"] = "application/octet-stream"
      payload = sealed.body
    }
    val timeout = if (longPoll) P2p.LONG_POLL_MS + 10_000 else P2p.REQUEST_TIMEOUT_MS
    client.request(method, target, headers, payload, timeout).use { response ->
      if (response.status != 200) throw ReceiverHttp.errorOf(response)
      val raw = response.readBody(P2p.WIRE_CHUNK_BYTES)
      val plain = try {
        P2pCrypto.openJson(metaKey, "s2r", method, path, response.header("x-hat-nonce"), raw)
      } catch (e: P2pError) {
        // A sender whose answers do not verify does not hold the session key.
        throw P2pError(if (e.code == "decrypt_failed") "decrypt_failed" else "invalid_payload", e.message)
      }
      return Json.parseObject(plain) ?: throw P2pError("invalid_payload", "The sender's answer is not an object")
    }
  }

  // ---- joining -------------------------------------------------------------------------------

  /** `POST /join`, retried while the sender has no photos set yet (`not_ready`). */
  fun join(): JoinResult {
    emit(mapOf("type" to "joinPhase", "phase" to "joining"))
    val started = clock()
    while (true) {
      try {
        val answer = sealedCall("POST", "/join", linkedMapOf("v" to P2p.PROTOCOL_VERSION, "clientId" to clientId, "name" to deviceName))
        val quality = JsonFields.string(answer, "quality")
        val total = JsonFields.long(answer, "total")
        val metadata = JsonFields.bool(answer, "metadata")
        val sender = JsonFields.string(answer, "senderName")
        if ((quality != "original" && quality != "long2048") || total == null || total !in 0..P2p.MAX_ITEMS.toLong() || metadata == null || sender == null) {
          throw P2pError("invalid_payload", "Malformed join answer")
        }
        return JoinResult(sessionId, mode, P2p.sanitizeName(sender).ifEmpty { "Phone" }, quality, metadata, total.toInt())
      } catch (e: P2pError) {
        if (e.code != "not_ready" || clock() - started > P2p.REQUEST_TIMEOUT_MS * 2) throw e
        pause(1_000)
      }
    }
  }

  // ---- pairing with the session code ---------------------------------------------------------

  // ---- download ------------------------------------------------------------------------------

  private var itemsDone = 0
  private var itemsFailed = 0
  private var itemsTotal = 0
  private var bytesDone = 0L
  private var bytesTotal = 0L
  private var bytesReceived = 0L
  private var receivedCount = 0
  private var lastProgressAt = 0L
  private val failures = ArrayList<Pair<String, String>>()
  private val pendingAcks = ArrayList<String>()
  private val pendingFailed = ArrayList<String>()

  private fun progress(force: Boolean, current: Triple<String, Long, Long>? = null) {
    val now = clock()
    if (!force && now - lastProgressAt < 250) return
    lastProgressAt = now
    emit(
      mapOf(
        "type" to "progress",
        "progress" to mapOf(
          "role" to "receiver",
          "itemsTotal" to itemsTotal,
          "itemsDone" to itemsDone,
          "itemsFailed" to itemsFailed,
          "bytesDone" to bytesDone + (current?.second ?: 0L),
          "bytesTotal" to bytesTotal,
          "current" to current?.let { mapOf("id" to it.first, "bytesDone" to it.second, "bytes" to it.third) },
        ),
      ),
    )
  }

  /**
   * Pulls the manifest page by page and every file not in `skip` into `destDir`, one at a time.
   * Returns when every item is stored or given up on. Throws `cancelled`, `session_ended`,
   * `network_lost` and the other fatal codes; files already stored stay.
   */
  fun download(destDir: File, skip: Set<String>): DownloadSummary {
    if (!destDir.isDirectory && !destDir.mkdirs()) throw P2pError("internal", "Cannot create the destination folder")
    emit(mapOf("type" to "state", "role" to "receiver", "state" to "transferring"))
    // What this session may take: the absolute cap, and the free space less a margin (what is stored already is not counted).
    val budget = minOf(maxSessionBytes, freeSpace(destDir) - diskMarginBytes)
    var planned = 0L
    var next = 0
    while (true) {
      checkCancelled()
      val raw = sealedCall("GET", "/manifest?from=$next&wait=1", null, longPoll = true)
      val page = ManifestPage.parse(raw) ?: throw P2pError("invalid_payload", "Malformed manifest page")
      if (page.sessionId != sessionId || page.from != next) throw P2pError("invalid_payload", "Unexpected manifest page")
      itemsTotal = page.total
      // A page that would take the session past what the phone can hold is refused before any of its files is fetched.
      planned += page.items.filter { it.id !in skip }.sumOf { it.bytes }
      if (planned > budget) throw P2pError("disk_full", "The photos need $planned bytes; this session may take $budget")
      for (item in page.items) {
        if (item.id in skip) {
          itemsDone++
          bytesDone += item.bytes
          bytesTotal += item.bytes
          pendingAcks.add(item.id)
          progress(force = false)
          continue
        }
        bytesTotal += item.bytes
        transfer(item, destDir)
        flushAcks()
      }
      next = page.from + page.items.size
      flushAcks()
      if (next >= page.total && page.ready == page.total) break
    }
    flushAcks(final = true)
    progress(force = true)
    return DownloadSummary(receivedCount, failures.toList(), bytesReceived)
  }

  private fun flushAcks(final: Boolean = false) {
    if (pendingAcks.isEmpty() && pendingFailed.isEmpty()) return
    try {
      sealedCall("POST", "/ack", linkedMapOf("ids" to pendingAcks.toList(), "failed" to pendingFailed.toList()))
      pendingAcks.clear()
      pendingFailed.clear()
    } catch (e: P2pError) {
      // The files are stored; the sender only uses the ack to free its temp files. Retried with the next one.
      if (e.code == "cancelled") throw e
      if (final && e.code in setOf("unauthorized", "session_ended", "session_expired")) return
    }
  }

  /** One file, with resume and up to `FILE_ATTEMPTS` attempts. Failures that mean "the connection is gone" end the download. */
  private fun transfer(item: ManifestItem, destDir: File) {
    val finalFile = File(destDir, P2p.receivedFileName(item.id, item.mime))
    val part = File(destDir, finalFile.name + ".part")
    if (!(finalFile.isFile && finalFile.length() == item.bytes) && freeSpace(destDir) - diskMarginBytes < item.bytes - (if (part.isFile) part.length() else 0L)) {
      throw P2pError("disk_full", "Not enough room for ${item.id}")
    }
    var last: P2pError? = null
    for (attempt in 1..P2p.FILE_ATTEMPTS) {
      checkCancelled()
      try {
        if (finalFile.isFile && finalFile.length() == item.bytes && sha256Of(finalFile) == item.sha256) {
          // Stored by an earlier download that was cut off before the app recorded it.
        } else {
          downloadOnce(item, part, finalFile)
        }
        itemsDone++
        receivedCount++
        bytesDone += item.bytes
        bytesReceived += item.bytes
        pendingAcks.add(item.id)
        val event = LinkedHashMap<String, Any?>(item.toJson())
        // `name` is the file's name inside the destination folder: JavaScript derives the stored path from it
        // (the `uri` may spell the app's folder differently from the document directory it knows).
        emit(mapOf("type" to "fileReceived", "item" to event, "uri" to "file://" + finalFile.absolutePath, "name" to finalFile.name))
        progress(force = true)
        return
      } catch (e: P2pError) {
        last = e
        when (e.code) {
          "decrypt_failed", "hash_mismatch" -> part.delete()
          "cancelled", "unauthorized", "session_ended", "session_expired", "disk_full" -> throw e
        }
        if (e.code in NO_RETRY) break
        if (attempt < P2p.FILE_ATTEMPTS) pause(P2p.RETRY_BACKOFF_MS[attempt - 1])
      }
    }
    val code = last?.code ?: "internal"
    // The connection itself is gone (the attempts above resumed from the same .part): further files would fail too.
    if (code == "network_lost" || code == "timeout") throw last!!
    itemsFailed++
    failures.add(item.id to code)
    pendingFailed.add(item.id)
    emit(mapOf("type" to "fileFailed", "itemId" to item.id, "code" to code))
    progress(force = true)
  }

  private val NO_RETRY = setOf("not_found", "source_unavailable", "range_invalid")

  private fun sha256Of(file: File): String {
    val md = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buffer = ByteArray(64 * 1024)
      while (true) {
        val n = input.read(buffer)
        if (n < 0) break
        md.update(buffer, 0, n)
      }
    }
    return P2p.hex(md.digest())
  }

  private fun downloadOnce(item: ManifestItem, part: File, finalFile: File) {
    val chunks = P2p.chunkCount(item.bytes)
    val md = MessageDigest.getInstance("SHA-256")

    // Resume at the last complete chunk: a half-written chunk is discarded.
    var resumeChunk = 0
    if (part.isFile) {
      val length = part.length()
      val keep = if (length >= item.bytes) item.bytes else length / P2p.CHUNK_BYTES * P2p.CHUNK_BYTES
      resumeChunk = if (length >= item.bytes) chunks else (keep / P2p.CHUNK_BYTES).toInt()
      try {
        if (length != keep) RandomAccessFile(part, "rw").use { it.setLength(keep) }
        part.inputStream().use { input ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            val n = input.read(buffer)
            if (n < 0) break
            md.update(buffer, 0, n)
          }
        }
      } catch (e: IOException) {
        throw storageError(e)
      }
    }

    if (resumeChunk < chunks) {
      val fileKey = P2pCrypto.deriveFileKey(sessionId, key, item.id)
      val nonceBase = Base64Url.decode(item.nonce)!!
      val wire = P2p.wireBytes(item.bytes)
      val start = resumeChunk.toLong() * P2p.WIRE_CHUNK_BYTES
      val headers = LinkedHashMap<String, String>()
      headers["Authorization"] = authHeader
      if (start > 0) headers["Range"] = "bytes=$start-"
      try {
        client.request("GET", "/files/${item.id}", headers, null, P2p.REQUEST_TIMEOUT_MS).use { response ->
          if (response.status != 200 && response.status != 206) throw ReceiverHttp.errorOf(response)
          if (response.contentLength != wire - start) throw P2pError("invalid_payload", "Unexpected Content-Length for ${item.id}")
          if (start > 0 && response.status != 206) throw P2pError("invalid_payload", "The sender ignored the Range header")
          try {
            FileOutputStream(part, true).use { out ->
              var written = resumeChunk.toLong() * P2p.CHUNK_BYTES
              Chunks.readSealedChunks(response.body, fileKey, nonceBase, item.id, item.bytes, resumeChunk) { plain, _ ->
                checkCancelled()
                out.write(plain)
                md.update(plain)
                written += plain.size
                progress(force = false, current = Triple(item.id, written, item.bytes))
              }
            }
          } catch (e: IOException) {
            throw if (e is java.net.SocketException || e is java.io.EOFException) P2pError("network_lost", e.message, e) else storageError(e)
          }
        }
      } finally {
        fileKey.fill(0)
      }
    }

    if (part.length() != item.bytes) throw P2pError("hash_mismatch", "Wrong size: ${part.length()} instead of ${item.bytes}")
    if (P2p.hex(md.digest()) != item.sha256) throw P2pError("hash_mismatch", "The SHA-256 does not match the manifest")
    if (finalFile.exists()) finalFile.delete()
    if (!part.renameTo(finalFile)) throw P2pError("internal", "Cannot rename ${part.name}")
  }

  private fun storageError(e: IOException): P2pError {
    val text = e.message.orEmpty()
    return P2pError(if (text.contains("ENOSPC") || text.contains("No space left")) "disk_full" else "internal", text, e)
  }
}
