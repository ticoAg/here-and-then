package expo.modules.p2ptransfer

import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicLong
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** A real sender and a real receiver over loopback sockets: the whole protocol with no Android in it. */
class TransferTest {
  private val harnesses = ArrayList<Harness>()
  private val dirs = ArrayList<File>()

  @After fun cleanUp() {
    harnesses.forEach { it.close() }
    dirs.forEach { it.deleteRecursively() }
  }

  private fun harness(
    files: Map<String, ByteArray>,
    codeUsable: Boolean = false,
    failing: Set<String> = emptySet(),
    liesAbout: Map<String, String> = emptyMap(),
    clock: () -> Long = System::currentTimeMillis,
    idleTimeoutMs: Long = P2p.IDLE_TIMEOUT_MS,
    openDelayMs: Long = 0,
  ) = Harness(files, codeUsable, failing, liesAbout, idleTimeoutMs, clock, openDelayMs).also { harnesses.add(it) }

  private fun dest(): File = tempDir("p2p-dest").also { dirs.add(it) }

  private val authToken = P2pCrypto.deriveAuthToken(Vectors.SID, Vectors.keyBytes)
  private val metaKey = P2pCrypto.deriveMetaKey(Vectors.SID, Vectors.keyBytes)

  private fun offer(h: Harness, ids: List<String>, quality: String = "long2048", metadata: String = "strip") {
    h.session.setManifest(quality, ids.map { sourceItem(it, metadata) })
  }

  private fun photos(vararg sizes: Pair<String, Int>): Map<String, ByteArray> = sizes.associate { (id, size) -> id to patternBytes(size, id.hashCode()) }

  /** A sealed call by hand, as a receiver would make it. */
  private fun sealedCall(h: Harness, method: String, target: String, body: Map<String, Any?>? = null, token: String? = authToken): Pair<Int, Map<String, Any?>?> {
    val path = target.substringBefore('?')
    val headers = LinkedHashMap<String, String>()
    if (token != null) headers["Authorization"] = "Bearer $token"
    var payload: ByteArray? = null
    if (body != null) {
      val sealed = P2pCrypto.sealJson(metaKey, "r2s", method, path, Json.writeBytes(body))
      headers["X-HAT-Nonce"] = sealed.nonceHeader
      payload = sealed.body
    }
    h.client().request(method, target, headers, payload).use { response ->
      val raw = response.readBody(100_000)
      if (response.status != 200) return response.status to Json.parseObject(raw)
      val plain = P2pCrypto.openJson(metaKey, "s2r", method, path, response.header("x-hat-nonce"), raw)
      return 200 to Json.parseObject(plain)
    }
  }

  private fun join(h: Harness, clientId: String): Pair<Int, Map<String, Any?>?> =
    sealedCall(h, "POST", "/join", mapOf("v" to 1, "clientId" to clientId, "name" to "Bob"))

  private fun clientId() = Base64Url.encode(P2p.randomBytes(16))

  @Test fun transfersEveryFileIntactAndTellsJavaScript() {
    val files = photos("p1" to 200_000, "p2" to 0, "p3" to 10, "p4" to 65_536)
    val h = harness(files)
    h.session.setManifest(
      "long2048",
      listOf(
        sourceItem("p1", "write", 35.5, 139.5, 90.0),
        sourceItem("p2"),
        sourceItem("p3"),
        sourceItem("p4"),
      ),
    )
    val events = CopyOnWriteArrayList<Map<String, Any?>>()
    val receiver = h.receiver(events)
    val joined = receiver.join()
    assertEquals("Ada", joined.senderName)
    assertEquals("long2048", joined.quality)
    assertEquals(true, joined.metadata)
    assertEquals(4, joined.total)

    val out = dest()
    val summary = receiver.download(out, emptySet())
    assertEquals(4, summary.received)
    assertEquals(emptyList<Pair<String, String>>(), summary.failed)
    assertEquals(files.values.sumOf { it.size.toLong() }, summary.bytes)
    for ((id, data) in files) assertArrayEquals(id, data, File(out, "$id.jpg").readBytes())
    assertEquals(0, out.listFiles()!!.count { it.name.endsWith(".part") })

    val received = events.filter { it["type"] == "fileReceived" }
    assertEquals(listOf("p1", "p2", "p3", "p4"), received.map { (it["item"] as Map<*, *>)["id"] })
    val first = received[0]["item"] as Map<*, *>
    assertEquals(35.5, first["lat"])
    assertEquals(90.0, first["heading"])
    assertTrue((received[0]["uri"] as String).startsWith("file://"))
    assertEquals(false, (received[1]["item"] as Map<*, *>).containsKey("lat"))
    assertNotNull(ManifestItem.parse(first as Map<String, Any?>, true))

    // The sender saw the receiver, the transfer and the end of it.
    assertEquals(listOf(true), h.eventsOfType("peer").map { it["connected"] })
    waitUntil { h.eventsOfType("state").any { it["state"] == "done" } }
    val states = h.eventsOfType("state").map { it["state"] }
    assertTrue(states.indexOf("connected") < states.indexOf("transferring"))
    assertTrue(states.indexOf("transferring") < states.indexOf("done"))
    waitUntil { (h.eventsOfType("progress").lastOrNull()?.get("progress") as? Map<*, *>)?.get("itemsDone") == 4 }
    val lastProgress = h.eventsOfType("progress").last()["progress"] as Map<*, *>
    assertEquals(4, lastProgress["itemsDone"])
    assertEquals(4, lastProgress["itemsTotal"])
    assertEquals(files.values.sumOf { it.size.toLong() }, lastProgress["bytesDone"])
    val receiverProgress = events.filter { it["type"] == "progress" }.last()["progress"] as Map<*, *>
    assertEquals("receiver", receiverProgress["role"])
    assertEquals(4, receiverProgress["itemsDone"])
  }

  @Test fun theManifestPromisesWhatTheFilesDeliver() {
    val files = photos("p1" to 70_000)
    val h = harness(files)
    offer(h, listOf("p1"))
    val clientId = clientId()
    assertEquals(200, join(h, clientId).first)
    val page = ManifestPage.parse(sealedCall(h, "GET", "/manifest?from=0&wait=1").second!!)!!
    assertEquals(1, page.items.size)
    assertEquals(70_000L, page.items[0].bytes)
    assertEquals(P2p.hex(P2p.sha256(files.getValue("p1"))), page.items[0].sha256)
    assertEquals(1, page.ready)
    assertEquals(1, page.total)
  }

  @Test fun resumesAPartFileAtTheLastCompleteChunk() {
    val files = photos("p1" to 200_000)
    val h = harness(files)
    offer(h, listOf("p1"))
    val receiver = h.receiver()
    receiver.join()
    val out = dest()
    // An earlier attempt got one chunk and a bit of the next one.
    File(out, "p1.jpg.part").writeBytes(files.getValue("p1").copyOf(P2p.CHUNK_BYTES + 1234))

    val summary = receiver.download(out, emptySet())
    assertEquals(1, summary.received)
    assertArrayEquals(files.getValue("p1"), File(out, "p1.jpg").readBytes())
    val fileRequest = h.requests.last { it.path == "/files/p1" }
    assertEquals("bytes=${P2p.WIRE_CHUNK_BYTES}-", fileRequest.header("range"))
  }

  @Test fun aCompletePartFileOnlyNeedsVerifying() {
    val files = photos("p1" to 100_000)
    val h = harness(files)
    offer(h, listOf("p1"))
    val receiver = h.receiver()
    receiver.join()
    val out = dest()
    File(out, "p1.jpg.part").writeBytes(files.getValue("p1"))
    assertEquals(1, receiver.download(out, emptySet()).received)
    assertEquals(0, h.requests.count { it.path == "/files/p1" })
    assertArrayEquals(files.getValue("p1"), File(out, "p1.jpg").readBytes())
  }

  @Test fun aCorruptPartFileIsDroppedAndTheFileDownloadedAgain() {
    val files = photos("p1" to 100_000)
    val h = harness(files)
    offer(h, listOf("p1"))
    val receiver = h.receiver()
    receiver.join()
    val out = dest()
    File(out, "p1.jpg.part").writeBytes(ByteArray(P2p.CHUNK_BYTES) { 7 }) // right size for a chunk, wrong bytes
    val summary = receiver.download(out, emptySet())
    assertEquals(1, summary.received)
    assertArrayEquals(files.getValue("p1"), File(out, "p1.jpg").readBytes())
    // The first try resumed after the bad chunk and failed its hash; the retry started from nothing.
    assertEquals(2, h.requests.count { it.path == "/files/p1" })
    assertEquals(null, h.requests.last { it.path == "/files/p1" }.header("range"))
  }

  @Test fun aFileWhoseHashDoesNotMatchIsGivenUpAfterThreeAttempts() {
    val files = photos("p1" to 5_000, "p2" to 5_000)
    val h = harness(files, liesAbout = mapOf("p1" to "0".repeat(64)))
    offer(h, listOf("p1", "p2"))
    val events = CopyOnWriteArrayList<Map<String, Any?>>()
    val receiver = h.receiver(events)
    receiver.join()
    val out = dest()
    val summary = receiver.download(out, emptySet())
    assertEquals(1, summary.received)
    assertEquals(listOf("p1" to "hash_mismatch"), summary.failed)
    assertEquals(P2p.FILE_ATTEMPTS, h.requests.count { it.path == "/files/p1" })
    assertFalse(File(out, "p1.jpg").exists())
    assertFalse(File(out, "p1.jpg.part").exists())
    assertTrue(File(out, "p2.jpg").exists())
    assertEquals(listOf("p1"), events.filter { it["type"] == "fileFailed" }.map { it["itemId"] })
    // The sender hears about it too, so it can free the temp file and count the item as settled.
    waitUntil { h.eventsOfType("state").any { it["state"] == "done" } }
  }

  @Test fun skippedItemsAreNotDownloadedButAreAcknowledged() {
    val files = photos("p1" to 5_000, "p2" to 5_000, "p3" to 5_000)
    val h = harness(files)
    offer(h, listOf("p1", "p2", "p3"))
    val receiver = h.receiver()
    receiver.join()
    val out = dest()
    val summary = receiver.download(out, setOf("p1", "p2"))
    assertEquals(1, summary.received)
    assertEquals(emptyList<String>(), listOf("p1", "p2").filter { File(out, "$it.jpg").exists() })
    assertEquals(0, h.requests.count { it.path == "/files/p1" || it.path == "/files/p2" })
    waitUntil { h.eventsOfType("state").any { it["state"] == "done" } }
  }

  @Test fun reportsItemsTheSenderCannotReadAndShrinksTheTotal() {
    val files = photos("p1" to 5_000, "p2" to 5_000, "p3" to 5_000)
    val h = harness(files, failing = setOf("p2"))
    offer(h, listOf("p1", "p2", "p3"))
    waitUntil { h.eventsOfType("fileFailed").isNotEmpty() }
    assertEquals("source_unavailable", h.eventsOfType("fileFailed").single()["code"])
    val receiver = h.receiver()
    receiver.join()
    val out = dest()
    val summary = receiver.download(out, emptySet())
    assertEquals(2, summary.received)
    assertTrue(File(out, "p1.jpg").exists() && File(out, "p3.jpg").exists())
    waitUntil { h.eventsOfType("state").any { it["state"] == "done" } }
    waitUntil { (h.eventsOfType("progress").lastOrNull()?.get("progress") as? Map<*, *>)?.get("itemsDone") == 2 }
    val progress = h.eventsOfType("progress").last()["progress"] as Map<*, *>
    assertEquals(2, progress["itemsTotal"])
    assertEquals(1, progress["itemsFailed"])
  }

  @Test fun transfersMoreItemsThanOneManifestPageHolds() {
    val files = (0 until 120).associate { "p$it" to patternBytes(100 + it, it) }
    val h = harness(files)
    offer(h, files.keys.sortedBy { it.substring(1).toInt() })
    val receiver = h.receiver()
    receiver.join()
    val out = dest()
    val summary = receiver.download(out, emptySet())
    assertEquals(120, summary.received)
    for ((id, data) in files) assertArrayEquals(id, data, File(out, "$id.jpg").readBytes())
    assertTrue(h.requests.count { it.path == "/manifest" } >= 3)
    // Pages never hold more than 50 items.
    val firstPage = ManifestPage.parse(sealedCall(h, "GET", "/manifest?from=0").second!!)!!
    assertTrue(firstPage.items.size <= P2p.MANIFEST_PAGE_ITEMS)
  }

  @Test fun preparesAtMost32ItemsAheadOfTheAcknowledgements() {
    val files = (0 until 40).associate { "p$it" to patternBytes(50, it) }
    val h = harness(files)
    offer(h, (0 until 40).map { "p$it" })
    waitUntil { h.preparer.prepared.size == P2p.PREPARE_AHEAD }
    Thread.sleep(300)
    assertEquals(P2p.PREPARE_AHEAD, h.preparer.prepared.size)
    assertEquals(200, join(h, clientId()).first)
    assertEquals(P2p.PREPARE_AHEAD, (sealedCall(h, "GET", "/manifest?from=0").second!!["ready"] as Long).toInt())

    assertEquals(200, sealedCall(h, "POST", "/ack", mapOf("ids" to listOf("p0", "p1", "p2"), "failed" to listOf("p3"))).first)
    waitUntil { h.preparer.prepared.size == P2p.PREPARE_AHEAD + 4 }
    Thread.sleep(300)
    assertEquals(P2p.PREPARE_AHEAD + 4, h.preparer.prepared.size)
    // Settled items are gone for good.
    assertEquals(404, rawStatus(h, "/files/p0"))
  }

  private fun rawStatus(h: Harness, target: String, headers: Map<String, String> = mapOf("Authorization" to "Bearer $authToken")): Int =
    h.client().request("GET", target, headers).use { it.status }

  @Test fun answersWithTheCodesOfTheProtocol() {
    val files = photos("p1" to 70_000)
    val h = harness(files)
    // Before the photos are set: not_ready.
    assertEquals(425, join(h, clientId()).first)
    offer(h, listOf("p1"))
    waitUntil { h.preparer.prepared.size == 1 }
    assertEquals(401, rawStatus(h, "/status", emptyMap()))
    assertEquals(401, rawStatus(h, "/status", mapOf("Authorization" to "Bearer wrong")))
    assertEquals(404, rawStatus(h, "/nothing"))
    assertEquals(404, rawStatus(h, "/files/nope"))
    assertEquals(416, rawStatus(h, "/files/p1", mapOf("Authorization" to "Bearer $authToken", "Range" to "bytes=5-")))
    assertEquals(416, rawStatus(h, "/files/p1", mapOf("Authorization" to "Bearer $authToken", "Range" to "bytes=${P2p.wireBytes(70_000)}-")))
    // A request sealed for another endpoint is not accepted here.
    val (status, _) = sealedCall(h, "POST", "/join", mapOf("v" to 1, "clientId" to "short", "name" to "x"))
    assertEquals(400, status)
    val sealedFor = P2pCrypto.sealJson(metaKey, "r2s", "POST", "/ack", Json.writeBytes(mapOf("ids" to emptyList<String>(), "failed" to emptyList<String>())))
    val wrongPath = h.client().request("POST", "/join", mapOf("Authorization" to "Bearer $authToken", "X-HAT-Nonce" to sealedFor.nonceHeader), sealedFor.body)
    assertEquals(400, wrongPath.use { it.status })
  }

  @Test fun servesAFileWithRangeAndContentRange() {
    val files = photos("p1" to 150_000)
    val h = harness(files)
    offer(h, listOf("p1"))
    waitUntil { h.preparer.prepared.size == 1 }
    val wire = P2p.wireBytes(150_000)
    h.client().request("GET", "/files/p1", mapOf("Authorization" to "Bearer $authToken")).use {
      assertEquals(200, it.status)
      assertEquals(wire, it.contentLength)
      assertEquals("bytes", it.header("accept-ranges"))
    }
    h.client().request("GET", "/files/p1", mapOf("Authorization" to "Bearer $authToken", "Range" to "bytes=${P2p.WIRE_CHUNK_BYTES}-")).use {
      assertEquals(206, it.status)
      assertEquals(wire - P2p.WIRE_CHUNK_BYTES, it.contentLength)
      assertEquals("bytes ${P2p.WIRE_CHUNK_BYTES}-${wire - 1}/$wire", it.header("content-range"))
    }
  }

  @Test fun oneReceiverAtATime() {
    val h = harness(photos("p1" to 100), clock = AtomicLong(1_000_000).let { now -> { now.get() } })
    offer(h, listOf("p1"))
    val a = clientId()
    val b = clientId()
    assertEquals(200, join(h, a).first)
    assertEquals(200, join(h, a).first) // the same receiver may reconnect
    assertEquals(409, join(h, b).first)
    assertEquals(listOf(true), h.eventsOfType("peer").map { it["connected"] })
  }

  @Test fun aSilentReceiverStopsBlockingAfterAMinute() {
    val now = AtomicLong(1_000_000)
    val h = harness(photos("p1" to 100), clock = { now.get() })
    offer(h, listOf("p1"))
    val a = clientId()
    val b = clientId()
    assertEquals(200, join(h, a).first)
    now.addAndGet(P2p.PEER_STALE_MS)
    h.session.tick()
    assertEquals(listOf(true, false), h.eventsOfType("peer").map { it["connected"] })
    assertEquals(200, join(h, b).first)
    assertEquals(listOf(true, false, true), h.eventsOfType("peer").map { it["connected"] })
  }

  @Test fun theFirstFileTakenFreezesTheManifest() {
    val files = photos("p1" to 100, "p2" to 100)
    val h = harness(files)
    offer(h, listOf("p1"))
    offer(h, listOf("p1", "p2")) // replacing is fine before anything was served
    val receiver = h.receiver()
    receiver.join()
    receiver.download(dest(), emptySet())
    val error = assertThrows(P2pError::class.java) { offer(h, listOf("p1")) }
    assertEquals("busy", error.code)
  }

  @Test fun aWrongKeyIsNotLetIn() {
    val h = harness(photos("p1" to 100))
    offer(h, listOf("p1"))
    val receiver = h.receiver(key = ByteArray(32) { 1 })
    assertEquals("unauthorized", assertThrows(P2pError::class.java) { receiver.join() }.code)
  }

  @Test fun anEmptyOfferIsDoneRightAway() {
    val h = harness(emptyMap())
    offer(h, emptyList())
    val receiver = h.receiver()
    assertEquals(0, receiver.join().total)
    assertEquals(0, receiver.download(dest(), emptySet()).received)
  }

  @Test fun theSessionEndsWhenIdleAndAnswersGoneAfterwards() {
    val now = AtomicLong(1_000_000)
    val h = harness(photos("p1" to 100), clock = { now.get() }, idleTimeoutMs = 60_000)
    offer(h, listOf("p1"))
    now.addAndGet(59_000)
    h.session.tick()
    assertTrue(h.endedReasons.isEmpty())
    now.addAndGet(1_000)
    h.session.tick()
    assertEquals(listOf("idle"), h.endedReasons.toList())
    assertEquals(listOf("idle"), h.eventsOfType("ended").map { it["reason"] })
    assertTrue(h.session.isEnded)
    assertEquals(410, rawStatus(h, "/status"))
    assertEquals(0, h.tempDir.listFiles()!!.size)
  }

  @Test fun activityMovesTheIdleDeadline() {
    val now = AtomicLong(1_000_000)
    val h = harness(photos("p1" to 100), clock = { now.get() }, idleTimeoutMs = 60_000)
    offer(h, listOf("p1"))
    val before = h.session.idleDeadline
    now.addAndGet(30_000)
    assertEquals(200, join(h, clientId()).first)
    assertEquals(before + 30_000, h.session.idleDeadline)
  }

  @Test fun endingForgetsTheKeysAndStopsServing() {
    val h = harness(photos("p1" to 100))
    offer(h, listOf("p1"))
    h.session.end("ended")
    h.session.end("ended") // idempotent
    assertEquals(listOf("ended"), h.endedReasons.toList())
    assertEquals(410, rawStatus(h, "/status"))
    assertEquals("session_ended", assertThrows(P2pError::class.java) { offer(h, listOf("p1")) }.code)
  }

  // ---- the session-code path --------------------------------------------------------------

  private fun pairInBackground(h: Harness, events: MutableList<Map<String, Any?>>, outcome: MutableList<Any>): Thread =
    Thread {
      try {
        outcome.add(CodePairing.pair(h.client(), Vectors.SID, "Bob", clientId(), { events.add(it) }))
      } catch (e: P2pError) {
        outcome.add(e)
      }
    }.also { it.isDaemon = true; it.start() }

  @Test fun pairsWithTheCodeAfterTheSendersApprovalAndThenTransfers() {
    val files = photos("p1" to 90_000)
    val h = harness(files, codeUsable = true)
    offer(h, listOf("p1"))
    val receiverEvents = CopyOnWriteArrayList<Map<String, Any?>>()
    val outcome = CopyOnWriteArrayList<Any>()
    val thread = pairInBackground(h, receiverEvents, outcome)

    waitUntil { h.eventsOfType("joinRequest").isNotEmpty() }
    val request = h.eventsOfType("joinRequest").single()
    assertEquals("Bob", request["deviceName"])
    waitUntil { receiverEvents.any { it["phase"] == "awaitingApproval" } }
    // Both screens show the same six digits.
    assertEquals(request["verificationCode"], receiverEvents.last { it["phase"] == "awaitingApproval" }["verificationCode"])
    assertEquals(
      listOf("pairing", "pairing", "awaitingApproval"),
      receiverEvents.map { it["phase"] },
    )
    assertNull(receiverEvents.first()["verificationCode"])
    waitUntil { h.eventsOfType("state").lastOrNull()?.get("state") == "pairing" }

    h.session.approveJoin(request["requestId"] as String, true)
    thread.join(10_000)
    val key = outcome.single() as ByteArray
    assertArrayEquals(Vectors.keyBytes, key)
    assertEquals("waiting", h.eventsOfType("state").last()["state"])

    val receiver = h.receiver(key = key)
    receiver.join()
    val out = dest()
    assertEquals(1, receiver.download(out, emptySet()).received)
    assertArrayEquals(files.getValue("p1"), File(out, "p1.jpg").readBytes())
  }

  @Test fun theSendersRefusalEndsThePairing() {
    val h = harness(photos("p1" to 100), codeUsable = true)
    offer(h, listOf("p1"))
    val outcome = CopyOnWriteArrayList<Any>()
    val thread = pairInBackground(h, CopyOnWriteArrayList(), outcome)
    waitUntil { h.eventsOfType("joinRequest").isNotEmpty() }
    h.session.approveJoin(h.eventsOfType("joinRequest").single()["requestId"] as String, false)
    thread.join(10_000)
    assertEquals("join_denied", (outcome.single() as P2pError).code)
  }

  @Test fun theCodePathDoesNotExistOnAHotspotSession() {
    val h = harness(photos("p1" to 100), codeUsable = false)
    offer(h, listOf("p1"))
    val outcome = CopyOnWriteArrayList<Any>()
    pairInBackground(h, CopyOnWriteArrayList(), outcome).join(10_000)
    assertEquals("not_found", (outcome.single() as P2pError).code)
  }

  @Test fun theApprovalOfAnUnknownRequestIsRefused() {
    val h = harness(photos("p1" to 100), codeUsable = true)
    assertEquals("not_found", assertThrows(P2pError::class.java) { h.session.approveJoin("nope", true) }.code)
  }

  @Test fun cancelStopsADownloadInProgress() {
    val files = (0 until 40).associate { "p$it" to patternBytes(30_000, it) }
    val h = harness(files, openDelayMs = 100)
    offer(h, (0 until 40).map { "p$it" })
    val events = CopyOnWriteArrayList<Map<String, Any?>>()
    val receiver = h.receiver(events)
    receiver.join()
    var failure: P2pError? = null
    val thread = Thread {
      try {
        receiver.download(dest(), emptySet())
      } catch (e: P2pError) {
        failure = e
      }
    }
    thread.start()
    waitUntil { events.any { it["type"] == "fileReceived" } }
    receiver.cancel()
    thread.join(10_000)
    assertEquals("cancelled", failure?.code)
    assertTrue(events.count { it["type"] == "fileReceived" } < 40)
  }
}
