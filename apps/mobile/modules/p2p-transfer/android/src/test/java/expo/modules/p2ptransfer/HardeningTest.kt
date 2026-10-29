package expo.modules.p2ptransfer

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Regression tests of the M5 review: what a hostile or merely unlucky peer, a vanishing photo and
 * the end of a session must not be able to do to the sender (the app) and to a receiver.
 */
class HardeningTest {
  private val harnesses = ArrayList<Harness>()
  private val dirs = ArrayList<File>()
  private val extras = ArrayList<AutoCloseable>()

  @After fun cleanUp() {
    harnesses.forEach { it.close() }
    extras.forEach { it.close() }
    dirs.forEach { it.deleteRecursively() }
  }

  private fun harness(
    files: Map<String, ByteArray>,
    codeUsable: Boolean = false,
    clock: () -> Long = System::currentTimeMillis,
    throwing: Map<String, () -> Throwable> = emptyMap(),
    sourceFor: (String, ByteArray) -> ByteSource = { _, data -> ByteArraySource(data) },
    headDeadlineMs: Long = Http.HEAD_DEADLINE_MS,
  ) = Harness(files, codeUsable, emptySet(), emptyMap(), P2p.IDLE_TIMEOUT_MS, clock, 0, throwing, sourceFor, headDeadlineMs = headDeadlineMs).also { harnesses.add(it) }

  private fun dest(): File = tempDir("p2p-hard").also { dirs.add(it) }

  private fun photos(vararg sizes: Pair<String, Int>): Map<String, ByteArray> = sizes.associate { (id, size) -> id to patternBytes(size, id.hashCode()) }

  private fun offer(h: Harness, ids: List<String>, quality: String = "original") {
    h.session.setManifest(quality, ids.map { sourceItem(it) })
  }

  private fun clientId() = Base64Url.encode(P2p.randomBytes(16))

  /** A client whose connections come from `ip` (any 127.x.y.z address is loopback on Linux). */
  private fun clientFrom(h: Harness, ip: String) = Http.Client("127.0.0.1", h.port) { host, port, timeout ->
    Socket().apply {
      bind(InetSocketAddress(InetAddress.getByName(ip), 0))
      connect(InetSocketAddress(host, port), timeout)
    }
  }

  private fun rawSocket(h: Harness, ip: String): Socket = Socket().apply {
    bind(InetSocketAddress(InetAddress.getByName(ip), 0))
    connect(InetSocketAddress("127.0.0.1", h.port), 1000)
    extras.add(this)
  }

  /** True when the other side has closed the connection (reading gives the end of the stream or a reset). */
  private fun isClosedByPeer(socket: Socket, waitMs: Int = 300): Boolean {
    socket.soTimeout = waitMs
    return try {
      socket.getInputStream().read() < 0
    } catch (_: SocketTimeoutException) {
      false
    } catch (_: IOException) {
      true
    }
  }

  /** Gives the bytes up to absolute offset `after` of the file, then fails. */
  private class BrokenStream(private var served: Int, private val after: Int, private val make: () -> Throwable) : InputStream() {
    override fun read(): Int {
      if (served >= after) throw make()
      served++
      return 1
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
      if (served >= after) throw make()
      val n = minOf(len, after - served)
      for (i in 0 until n) b[off + i] = 1
      served += n
      return n
    }
  }

  private class BrokenSource(private val size: Long, private val opening: (() -> Throwable)? = null, private val reading: (() -> Throwable)? = null) : ByteSource {
    override val bytes: Long = size

    override fun open(offset: Long): InputStream {
      opening?.let { throw it() }
      return BrokenStream(offset.toInt(), 70_000) { reading!!() }
    }
  }

  // ---- 1: nothing that goes wrong on a thread of the module may end the app ----------------

  @Test fun aSourceThatVanishesBeforeTheFirstByteDoesNotCrashTheServerThread() {
    val data = patternBytes(100_000, 3)
    val h = harness(mapOf("p1" to data), sourceFor = { _, d -> BrokenSource(d.size.toLong(), opening = { P2pError("source_unavailable", "gone") }) })
    offer(h, listOf("p1"))
    val me = clientId()
    val receiver = h.receiver(clientId = me)
    receiver.join()
    val failure = assertThrows(P2pError::class.java) { receiver.download(dest(), emptySet()) }
    assertEquals("network_lost", failure.code)
    assertEquals(emptyList<Throwable>(), h.uncaught)
    // The sender's screen hears about it, and the server still answers.
    waitUntil { h.eventsOfType("error").isNotEmpty() }
    assertEquals("source_unavailable", h.eventsOfType("error").first()["code"])
    assertEquals(false, h.eventsOfType("error").first()["fatal"])
    assertEquals(1, h.receiver(clientId = me).join().total)
    assertFalse(h.session.isEnded)
  }

  @Test fun aSourceThatFailsInTheMiddleOfTheStreamDoesNotCrashTheServerThread() {
    val failures = listOf<() -> Throwable>({ IOException("read failed") }, { IllegalStateException("closed") }, { P2pError("source_unavailable", "shorter") })
    for (make in failures) {
      val h = harness(mapOf("p1" to patternBytes(200_000, 1)), sourceFor = { _, d -> BrokenSource(d.size.toLong(), reading = make) })
      offer(h, listOf("p1"))
      val me = clientId()
      val receiver = h.receiver(clientId = me)
      receiver.join()
      assertThrows(P2pError::class.java) { receiver.download(dest(), emptySet()) }
      Thread.sleep(100)
      assertEquals(emptyList<Throwable>(), h.uncaught)
      assertEquals(1, h.receiver(clientId = me).join().total)
    }
  }

  @Test fun aHandlerThatThrowsAnythingIsAnsweredOrTheConnectionClosed() {
    val uncaught = CopyOnWriteArrayList<Throwable>()
    val executor = Executors.newCachedThreadPool(P2pThreads.factory("p2p-http", NO_LOG) { uncaught.add(it) })
    val serverSocket = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
    val server = Http.Server(serverSocket, executor) { request ->
      when (request.path) {
        "/before" -> throw Exception("a checked exception, before the head")
        else -> Http.Response(200, contentLength = 10, stream = { out ->
          out.write(1)
          throw Exception("a checked exception, after the head")
        })
      }
    }.also { it.start() }
    extras.add(AutoCloseable { server.stop(); executor.shutdownNow() })
    val client = Http.Client("127.0.0.1", server.port) { host, port, timeout -> Socket().apply { connect(InetSocketAddress(host, port), timeout) } }

    client.request("GET", "/before").use { assertEquals(422, it.status) } // source_unavailable
    client.request("GET", "/after").use {
      assertEquals(200, it.status)
      assertEquals("network_lost", assertThrows(P2pError::class.java) { it.readBody(10) }.code)
    }
    Thread.sleep(100)
    assertEquals(emptyList<Throwable>(), uncaught)
    client.request("GET", "/before").use { assertEquals(422, it.status) } // still serving
  }

  @Test fun aPhotoThatCannotBePreparedFailsOnlyItselfWhateverItThrows() {
    val files = photos("p1" to 100, "p2" to 100, "p3" to 100)
    val h = harness(files, throwing = mapOf("p2" to { IOException("disk") }))
    offer(h, listOf("p1", "p2", "p3"))
    waitUntil { h.preparer.prepared.size == 2 }
    waitUntil { h.eventsOfType("fileFailed").isNotEmpty() }
    assertEquals("p2", h.eventsOfType("fileFailed").single()["itemId"])
    assertEquals("source_unavailable", h.eventsOfType("fileFailed").single()["code"])
    assertFalse(h.session.isEnded)
    assertEquals(2, h.receiver().also { it.join() }.download(dest(), emptySet()).received)
  }

  @Test fun anErrorThatEscapesThePrepareThreadEndsTheSessionInsteadOfTheProcess() {
    val h = harness(photos("p1" to 100), throwing = mapOf("p1" to { StackOverflowError() }))
    offer(h, listOf("p1"))
    waitUntil { h.session.isEnded }
    assertEquals(listOf("error"), h.endedReasons.toList())
    val fatal = h.eventsOfType("error").single()
    assertEquals("internal", fatal["code"])
    assertEquals(true, fatal["fatal"])
  }

  @Test fun endingWhilePreparingLeavesNoExceptionAndNoFiles() {
    val release = CountDownLatch(1)
    val started = CountDownLatch(1)
    val prepareThread = arrayOfNulls<Thread>(1)
    val logged = CopyOnWriteArrayList<String>()
    val temp = tempDir("p2p-end").also { dirs.add(it) }
    val preparer = object : ItemPreparer {
      override fun prepare(item: SourceItem, quality: String, tempDir: File): PreparedItem {
        prepareThread[0] = Thread.currentThread()
        File(tempDir, "${item.id}.part").writeBytes(ByteArray(10))
        started.countDown()
        release.await(5, TimeUnit.SECONDS)
        // What a real preparer does when its folder was deleted under it.
        throw IOException("No such file or directory")
      }
    }
    val ended = CopyOnWriteArrayList<String>()
    val session = SenderSession(
      SenderSession.Config(Vectors.SID, Vectors.keyBytes, "Ada", "lan", false),
      preparer,
      temp,
      { },
      { ended.add(it) },
      log = { message, _ -> logged.add(message) },
    )
    session.setManifest("original", listOf(sourceItem("p1"), sourceItem("p2")))
    assertTrue(started.await(5, TimeUnit.SECONDS))
    session.end("ended")
    release.countDown()
    prepareThread[0]!!.join(5_000)
    assertFalse("the prepare thread stopped", prepareThread[0]!!.isAlive)
    assertEquals(listOf("ended"), ended.toList())
    assertTrue(logged.none { it.startsWith("Uncaught") })
    assertEquals(0, temp.listFiles()!!.size)
  }

  // ---- 2: a stranger cannot turn the sender's screen around -------------------------------

  private fun pairBody(sid: String = Vectors.SID, publicKey: String): Map<String, Any?> = linkedMapOf(
    "v" to 1,
    "sid" to sid,
    "name" to "Mum's phone",
    "clientId" to clientId(),
    "commit" to P2p.publicKeyCommitment(publicKey),
  )

  private fun newReceiverKey() = Base64Url.encode(P2pCrypto.encodePublicKey(P2pCrypto.generateKeyPair().public))

  @Test fun aStrangerWhilePhotosAreMovingIsTurnedAwayAndNothingIsShown() {
    val files = photos("p1" to 400_000, "p2" to 400_000)
    val h = Harness(files, codeUsable = true, openDelayMs = 700).also { harnesses.add(it) }
    h.session.setManifest("original", listOf(sourceItem("p1"), sourceItem("p2")))
    val receiver = h.receiver()
    receiver.join()
    val download = Thread { receiver.download(dest(), emptySet()) }.also { it.isDaemon = true; it.start() }
    waitUntil { h.eventsOfType("state").any { it["state"] == "transferring" } }

    val answer = assertThrows(P2pError::class.java) {
      ReceiverHttp.plainCall(clientFrom(h, "127.0.0.7"), "POST", "/pair", pairBody(publicKey = newReceiverKey()))
    }
    assertEquals("busy", answer.code)
    download.join(20_000)
    assertEquals(emptyList<Map<String, Any?>>(), h.eventsOfType("joinRequest"))
    assertFalse(h.eventsOfType("state").any { it["state"] == "pairing" })
  }

  @Test fun aRequestWhileWaitingMovesToPairingAndBackToTheTrueState() {
    val h = harness(photos("p1" to 100), codeUsable = true)
    offer(h, listOf("p1"))
    val receiverKey = newReceiverKey()
    val client = clientFrom(h, "127.0.0.7")
    val requestId = ReceiverHttp.plainCall(client, "POST", "/pair", pairBody(publicKey = receiverKey))["requestId"] as String
    ReceiverHttp.plainCall(client, "POST", "/pair/$requestId/key", mapOf("receiverPublicKey" to receiverKey))
    waitUntil { h.eventsOfType("joinRequest").isNotEmpty() }
    assertEquals(listOf("pairing"), h.eventsOfType("state").map { it["state"] })
    h.session.approveJoin(requestId, false)
    assertEquals(listOf("pairing", "waiting"), h.eventsOfType("state").map { it["state"] })
  }

  @Test fun aRequestOnAFinishedSessionDoesNotInventAPairingStateAndDenialRestoresDone() {
    val now = AtomicLong(1_000_000)
    val h = harness(photos("p1" to 100), codeUsable = true, clock = { now.get() })
    offer(h, listOf("p1"))
    val receiver = h.receiver()
    receiver.join()
    receiver.download(dest(), emptySet())
    waitUntil { h.eventsOfType("state").any { it["state"] == "done" } }
    // The receiver goes quiet for a minute: the sender no longer counts it as connected.
    now.addAndGet(P2p.PEER_STALE_MS)
    h.session.tick()
    val before = h.eventsOfType("state").size

    val receiverKey = newReceiverKey()
    val client = clientFrom(h, "127.0.0.7")
    val requestId = ReceiverHttp.plainCall(client, "POST", "/pair", pairBody(publicKey = receiverKey))["requestId"] as String
    ReceiverHttp.plainCall(client, "POST", "/pair/$requestId/key", mapOf("receiverPublicKey" to receiverKey))
    waitUntil { h.eventsOfType("joinRequest").isNotEmpty() }
    assertEquals(before, h.eventsOfType("state").size) // no `pairing`
    h.session.approveJoin(requestId, false)
    assertEquals("done", h.eventsOfType("state").last()["state"])
  }

  @Test fun theSendersNameIsNotInTheUnauthenticatedPairAnswer() {
    val h = harness(photos("p1" to 100), codeUsable = true)
    offer(h, listOf("p1"))
    val answer = ReceiverHttp.plainCall(h.client(), "POST", "/pair", pairBody(publicKey = newReceiverKey()))
    assertEquals(setOf("requestId", "senderPublicKey"), answer.keys)
    // It reaches a receiver that holds the key, sealed.
    assertEquals("Ada", h.receiver().join().senderName)
  }

  // ---- 3: slowloris -------------------------------------------------------------------------

  @Test fun aHeadThatTricklesInIsDroppedAtTheDeadlineHoweverSlowItGoes() {
    val h = harness(photos("p1" to 100), headDeadlineMs = 500)
    val socket = rawSocket(h, "127.0.0.7")
    val out = socket.getOutputStream()
    out.write("GET /status HTTP/1.1\r\n".toByteArray())
    val trickle = Thread {
      try {
        repeat(40) {
          out.write('X'.code)
          out.flush()
          Thread.sleep(100)
        }
      } catch (_: IOException) {
      } catch (_: InterruptedException) {
      }
    }.also { it.isDaemon = true; it.start() }
    val started = System.nanoTime()
    socket.soTimeout = 3_000
    val closed = try {
      socket.getInputStream().read() < 0
    } catch (_: SocketTimeoutException) {
      false
    } catch (_: IOException) {
      true
    }
    trickle.interrupt()
    assertTrue("the server closed the connection", closed)
    assertTrue("within about the deadline, not the request timeout", System.nanoTime() - started < 2_000_000_000L)
  }

  @Test fun connectionsHeldOpenByStrangersDoNotStarveTheRealReceiver() {
    val h = harness(photos("p1" to 100))
    offer(h, listOf("p1"))
    // Eight addresses, two half-open connections each: far more than the head readers the server has.
    val strangers = (2..9).flatMap { n -> (1..2).map { rawSocket(h, "127.0.0.$n").also { s -> s.getOutputStream().write("GET /status HTTP/1.1\r\n".toByteArray()) } } }
    assertEquals(16, strangers.size)
    Thread.sleep(200)
    val receiver = h.receiver()
    assertEquals(1, receiver.join().total)
    assertEquals(1, receiver.download(dest(), emptySet()).received)
  }

  @Test fun anAddressGetsTwoUnfinishedConnectionsAtMost() {
    val h = harness(photos("p1" to 100))
    val sockets = (1..5).map { rawSocket(h, "127.0.0.9").also { s -> s.getOutputStream().write("GET".toByteArray()) } }
    Thread.sleep(200)
    val closed = sockets.count { isClosedByPeer(it) }
    assertEquals(3, closed)
  }

  @Test fun pairingCallsCannotUseUpTheSlotsOfTheAuthenticated() {
    val h = harness(photos("p1" to 100), codeUsable = true)
    offer(h, listOf("p1"))
    // Four strangers (the pairing slots) each hold a long poll for the decision on their request.
    (2..5).forEach { n ->
      val key = newReceiverKey()
      val client = clientFrom(h, "127.0.0.$n")
      val id = ReceiverHttp.plainCall(client, "POST", "/pair", pairBody(publicKey = key))["requestId"] as String
      ReceiverHttp.plainCall(client, "POST", "/pair/$id/key", mapOf("receiverPublicKey" to key))
      Thread { runCatching { ReceiverHttp.plainCall(client, "GET", "/pair/$id?wait=1", null, longPoll = true) } }.also { it.isDaemon = true; it.start() }
    }
    Thread.sleep(300)
    // A fifth stranger is told the sender is busy, without anything being evicted.
    val key = newReceiverKey()
    val sixth = clientFrom(h, "127.0.0.6")
    assertEquals("busy", assertThrows(P2pError::class.java) { ReceiverHttp.plainCall(sixth, "POST", "/pair", pairBody(publicKey = key)) }.code)
    // The real receiver is unaffected.
    val receiver = h.receiver()
    assertEquals(1, receiver.join().total)
    assertEquals(1, receiver.download(dest(), emptySet()).received)
  }

  // ---- 8: only a request that proves the key is activity -----------------------------------

  @Test fun unauthenticatedCallsDoNotMoveTheIdleDeadline() {
    val now = AtomicLong(1_000_000)
    val h = harness(photos("p1" to 100), clock = { now.get() })
    offer(h, listOf("p1"))
    val start = h.session.idleDeadline
    now.addAndGet(20 * 60_000)
    h.client().request("GET", "/status", mapOf("Authorization" to "Bearer wrong")).use { assertEquals(401, it.status) }
    h.client().request("GET", "/status").use { assertEquals(401, it.status) }
    h.client().request("POST", "/pair", mapOf("Content-Type" to "application/json"), "{}".toByteArray()).use { assertEquals(404, it.status) }
    assertEquals(start, h.session.idleDeadline)
    // The real receiver's call does.
    h.receiver().join()
    assertEquals(start + 20 * 60_000, h.session.idleDeadline)
  }

  // ---- 5: files the receiver gave up on can be asked for again -----------------------------

  /** Serves wrong bytes for its first `bad` opens (so the receiver's hash check fails), then the right ones. */
  private class FlakySource(private val data: ByteArray, private val bad: Int, private val opens: AtomicInteger) : ByteSource {
    override val bytes: Long = data.size.toLong()

    override fun open(offset: Long): InputStream {
      val wrong = opens.incrementAndGet() <= bad
      val source = if (wrong) data.copyOf().also { it[0] = (it[0] + 1).toByte() } else data
      return source.inputStream().also { it.skip(offset) }
    }
  }

  @Test fun aFileTheReceiverGaveUpOnIsServedAgainAfterItJoinsAnew() {
    val files = photos("p1" to 5_000, "p2" to 5_000)
    val opens = AtomicInteger()
    val h = harness(files, sourceFor = { id, data -> if (id == "p1") FlakySource(data, P2p.FILE_ATTEMPTS, opens) else ByteArraySource(data) })
    offer(h, listOf("p1", "p2"))
    val me = clientId()

    val first = h.receiver(clientId = me)
    first.join()
    val out = dest()
    val summary = first.download(out, emptySet())
    assertEquals(listOf("p1" to "hash_mismatch"), summary.failed)
    waitUntil { h.eventsOfType("state").any { it["state"] == "done" } }
    waitUntil { (h.eventsOfType("progress").last()["progress"] as Map<*, *>)["itemsFailed"] == 1 }

    // The module forgot the session after the download (like the real one); the receiver comes back.
    val second = h.receiver(clientId = me)
    second.join()
    val retry = second.download(out, setOf("p2"))
    assertEquals(emptyList<Pair<String, String>>(), retry.failed)
    assertEquals(1, retry.received)
    assertArrayEquals(files.getValue("p1"), File(out, "p1.jpg").readBytes())
    // The sender went back to work and finished again, with nothing failed any more.
    waitUntil { h.eventsOfType("state").map { it["state"] }.let { s -> s.lastIndexOf("done") > s.lastIndexOf("transferring") && s.count { it == "done" } == 2 } }
    waitUntil { (h.eventsOfType("progress").last()["progress"] as Map<*, *>)["itemsFailed"] == 0 }
  }

  @Test fun theSenderKeepsAFailedFileUntilItIsAckedAsStored() {
    val files = photos("p1" to 100)
    val h = harness(files)
    offer(h, listOf("p1"))
    val receiver = h.receiver()
    receiver.join()
    val authToken = P2pCrypto.deriveAuthToken(Vectors.SID, Vectors.keyBytes)
    val metaKey = P2pCrypto.deriveMetaKey(Vectors.SID, Vectors.keyBytes)
    fun ack(ids: List<String>, failed: List<String>) {
      val sealed = P2pCrypto.sealJson(metaKey, "r2s", "POST", "/ack", Json.writeBytes(mapOf("ids" to ids, "failed" to failed)))
      h.client().request("POST", "/ack", mapOf("Authorization" to "Bearer $authToken", "X-HAT-Nonce" to sealed.nonceHeader), sealed.body).use { assertEquals(200, it.status) }
    }
    fun fileStatus() = h.client().request("GET", "/files/p1", mapOf("Authorization" to "Bearer $authToken")).use { it.status }
    ack(emptyList(), listOf("p1"))
    assertEquals(200, fileStatus())
    ack(listOf("p1"), emptyList())
    assertEquals(404, fileStatus())
    // A late "failed" for a file that was stored does not bring it back.
    ack(emptyList(), listOf("p1"))
    assertEquals(404, fileStatus())
  }

  // ---- 12: a session cannot take more than the phone can hold --------------------------------

  @Test fun aManifestBeyondTheRoomOnThePhoneIsRefusedBeforeAnyFileIsFetched() {
    val h = harness(photos("p1" to 6_000, "p2" to 6_000))
    offer(h, listOf("p1", "p2"))
    val receiver = h.receiver(freeSpace = P2p.DISK_MARGIN_BYTES + 10_000)
    receiver.join()
    assertEquals("disk_full", assertThrows(P2pError::class.java) { receiver.download(dest(), emptySet()) }.code)
    assertEquals(0, h.requests.count { it.path.startsWith("/files/") })
  }

  @Test fun theAbsoluteCapAppliesWhateverTheFreeSpace() {
    val h = harness(photos("p1" to 6_000, "p2" to 6_000))
    offer(h, listOf("p1", "p2"))
    val receiver = h.receiver(maxSessionBytes = 10_000)
    receiver.join()
    assertEquals("disk_full", assertThrows(P2pError::class.java) { receiver.download(dest(), emptySet()) }.code)
    assertEquals(0, h.requests.count { it.path.startsWith("/files/") })
  }

  @Test fun filesStoredEarlierDoNotCountAgainstTheRoom() {
    val h = harness(photos("p1" to 6_000, "p2" to 6_000))
    offer(h, listOf("p1", "p2"))
    val receiver = h.receiver(maxSessionBytes = 10_000)
    receiver.join()
    val summary = receiver.download(dest(), setOf("p1"))
    assertEquals(1, summary.received)
  }

  @Test fun aSessionWithinTheLimitsIsTakenInFull() {
    val h = harness(photos("p1" to 6_000, "p2" to 6_000))
    offer(h, listOf("p1", "p2"))
    val receiver = h.receiver(freeSpace = P2p.DISK_MARGIN_BYTES + 12_000, maxSessionBytes = 12_000)
    receiver.join()
    assertEquals(2, receiver.download(dest(), emptySet()).received)
  }
}
