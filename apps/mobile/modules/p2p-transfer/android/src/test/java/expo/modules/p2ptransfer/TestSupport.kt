package expo.modules.p2ptransfer

import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.file.Files
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/** The fixed session of docs/tech-stack.md 7.5's test vectors. */
object Vectors {
  const val SID = "AAECAwQFBgcICQoLDA0ODw" // bytes 0..15
  const val KEY = "__79_Pv6-fj39vX08_Lx8O_u7ezr6uno5-bl5OPi4eA" // bytes 255 down to 224
  const val SENDER_PUB = "BB4YUy_UdUwC8wQdnHXOszuD_9gax85P6ILMscmLxYlupGwxHE4v9A3ZajZT5uRURdMt_khuztdcepDGoYiBwKM"
  const val RECEIVER_PUB = "BHE1-k_ZOgnc6Yu_aBtL_PUOfA1jVOYq-wv_KjQpYXhl7UwfAt25Aj7lalV-UV1qncZsEfIglg3llDNN9Yh3ZyQ"

  val keyBytes: ByteArray get() = Base64Url.decode(KEY)!!
}

fun hexToBytes(hex: String): ByteArray = ByteArray(hex.length / 2) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

fun bytesOf(vararg values: Int): ByteArray = ByteArray(values.size) { values[it].toByte() }

/** Deterministic pseudo-random bytes. */
fun patternBytes(size: Int, seed: Int = 1): ByteArray {
  val out = ByteArray(size)
  var x = seed * 2654435761L + 12345
  for (i in out.indices) {
    x = x * 6364136223846793005L + 1442695040888963407L
    out[i] = (x ushr 56).toByte()
  }
  return out
}

class ByteArraySource(private val data: ByteArray, private val openDelayMs: Long = 0) : ByteSource {
  override val bytes: Long = data.size.toLong()

  override fun open(offset: Long): InputStream {
    require(offset <= data.size)
    if (openDelayMs > 0) Thread.sleep(openDelayMs)
    return ByteArrayInputStream(data, offset.toInt(), data.size - offset.toInt())
  }
}

/** Prepares in-memory "photos"; ids in `failing` are unreadable. Records the order of the calls. */
class FakePreparer(
  private val files: Map<String, ByteArray>,
  private val failing: Set<String> = emptySet(),
  /** A hash to claim instead of the real one, per id (a sender that lies about a file). */
  private val liesAbout: Map<String, String> = emptyMap(),
  private val openDelayMs: Long = 0,
  /** What `prepare` throws for an id (anything: an IOException, a bug, an Error). */
  private val throwing: Map<String, () -> Throwable> = emptyMap(),
  /** The bytes behind an id, when a test wants to change them from call to call (a flaky source). */
  private val sourceFor: (String, ByteArray) -> ByteSource = { _, data -> ByteArraySource(data, openDelayMs) },
) : ItemPreparer {
  val prepared = CopyOnWriteArrayList<String>()

  override fun prepare(item: SourceItem, quality: String, tempDir: File): PreparedItem {
    throwing[item.id]?.let { throw it() }
    if (item.id in failing) throw P2pError("source_unavailable", "gone")
    val data = files[item.id] ?: throw P2pError("source_unavailable", "unknown")
    val withMetadata = item.metadata == "write"
    val manifest = ManifestItem(
      id = item.id,
      name = item.name.ifEmpty { item.id },
      bytes = data.size.toLong(),
      mime = "image/jpeg",
      width = 40,
      height = 30,
      takenAt = item.takenAt,
      offsetMin = item.offsetMin,
      lat = if (withMetadata) item.lat else null,
      lng = if (withMetadata) item.lng else null,
      heading = if (withMetadata) item.heading else null,
      sha256 = liesAbout[item.id] ?: P2p.hex(P2p.sha256(data)),
      nonce = Base64Url.encode(P2p.randomBytes(12)),
    )
    prepared.add(item.id)
    return PreparedItem(manifest, sourceFor(item.id, data), null)
  }
}

fun sourceItem(id: String, metadata: String = "strip", lat: Double? = null, lng: Double? = null, heading: Double? = null) = SourceItem(
  id = id,
  uri = "content://media/$id",
  name = "$id.jpg",
  mime = "image/jpeg",
  width = 40,
  height = 30,
  takenAt = 1_760_000_000_000,
  offsetMin = 540,
  metadata = metadata,
  lat = lat,
  lng = lng,
  heading = heading,
)

/** A sender session behind a real loopback HTTP server, and a client to reach it. */
class Harness(
  files: Map<String, ByteArray>,
  codeUsable: Boolean = false,
  failing: Set<String> = emptySet(),
  liesAbout: Map<String, String> = emptyMap(),
  idleTimeoutMs: Long = P2p.IDLE_TIMEOUT_MS,
  val clock: () -> Long = System::currentTimeMillis,
  openDelayMs: Long = 0,
  throwing: Map<String, () -> Throwable> = emptyMap(),
  sourceFor: (String, ByteArray) -> ByteSource = { _, data -> ByteArraySource(data, openDelayMs) },
  maxPerAddress: Int = 2,
  maxHeadReaders: Int = 6,
  headDeadlineMs: Long = Http.HEAD_DEADLINE_MS,
) {
  val events = CopyOnWriteArrayList<Map<String, Any?>>()
  val preparer = FakePreparer(files, failing, liesAbout, openDelayMs, throwing, sourceFor)
  /** Exceptions that escaped a thread of the HTTP server: in the app each of them would end the process. */
  val uncaught = CopyOnWriteArrayList<Throwable>()
  val tempDir: File = Files.createTempDirectory("p2p-sender").toFile()
  val endedReasons = CopyOnWriteArrayList<String>()
  val requests = CopyOnWriteArrayList<Http.Request>()
  val session = SenderSession(
    SenderSession.Config(Vectors.SID, Vectors.keyBytes, "Ada", "lan", codeUsable, idleTimeoutMs),
    preparer,
    tempDir,
    { events.add(it) },
    { endedReasons.add(it) },
    clock,
  )
  private val executor = Executors.newCachedThreadPool(P2pThreads.factory("p2p-http", NO_LOG) { uncaught.add(it) })
  private val serverSocket = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
  val server = Http.Server(
    serverSocket,
    executor,
    maxHeadReaders = maxHeadReaders,
    maxPerAddress = maxPerAddress,
    headDeadlineMs = headDeadlineMs,
    isAuthenticated = session::isAuthorized,
  ) {
    requests.add(it)
    session.handle(it)
  }.also { it.start() }
  val port: Int get() = server.port

  fun client(): Http.Client = Http.Client("127.0.0.1", port) { host, p, timeout ->
    java.net.Socket().apply { connect(java.net.InetSocketAddress(host, p), timeout) }
  }

  fun receiver(
    destEvents: MutableList<Map<String, Any?>> = CopyOnWriteArrayList(),
    clientId: String = Base64Url.encode(P2p.randomBytes(16)),
    key: ByteArray = Vectors.keyBytes,
    sessionId: String = Vectors.SID,
    http: Http.Client = client(),
    /** Free bytes the receiver sees (a terabyte unless a test is about room). */
    freeSpace: Long = 1L shl 40,
    maxSessionBytes: Long = P2p.MAX_SESSION_BYTES,
  ) = ReceiverSession(sessionId, key, "lan", http, clientId, "Bob", { destEvents.add(it) }, sleep = {}, freeSpace = { freeSpace }, maxSessionBytes = maxSessionBytes)

  fun close() {
    server.stop()
    executor.shutdownNow()
    session.end("ended")
    tempDir.deleteRecursively()
  }

  fun eventsOfType(type: String) = events.filter { it["type"] == type }
}

fun tempDir(prefix: String = "p2p-test"): File = Files.createTempDirectory(prefix).toFile()

fun waitUntil(timeoutMs: Long = 5_000, condition: () -> Boolean) {
  val deadline = System.nanoTime() + timeoutMs * 1_000_000
  while (!condition()) {
    if (System.nanoTime() > deadline) throw AssertionError("Timed out waiting for a condition")
    Thread.sleep(10)
  }
}
