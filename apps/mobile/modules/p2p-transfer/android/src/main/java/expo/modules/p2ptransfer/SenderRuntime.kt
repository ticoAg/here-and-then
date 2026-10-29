package expo.modules.p2ptransfer

import android.app.Activity
import android.content.Context
import android.util.Log
import java.io.File
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/**
 * One sender session on a real phone: the hotspot (or the Wi-Fi address), the server socket, the
 * NSD record, the wake locks and the [SenderSession] that speaks the protocol. Blocking calls;
 * the module runs them off the JS thread.
 */
class SenderRuntime(
  private val context: Context,
  private val networks: WifiNetworks,
  private val emit: (Map<String, Any?>) -> Unit,
  activity: () -> Activity?,
  /** Called once the session is over and everything is released. */
  private val onFinished: () -> Unit,
) {
  private val hotspot = Hotspot(context, networks)
  private val nsd = Nsd(context)
  private val locks = SessionLocks(context, activity)
  private val lock = Any()
  private val log: P2pLogger = { message, error -> Log.e("P2pTransfer", message, error) }

  private var session: SenderSession? = null
  private var server: Http.Server? = null
  private var scheduler: ScheduledExecutorService? = null
  private var httpExecutor: ExecutorService? = null
  private var hotspotStarted: Hotspot.Started? = null
  private var registration: Nsd.Registration? = null
  private var tempDir: File? = null
  private var starting = false

  val isActive: Boolean get() = synchronized(lock) { starting || session?.isEnded == false }

  fun start(senderName: String, mode: String, idleTimeoutMs: Long?): Map<String, Any?> {
    synchronized(lock) {
      if (starting || session?.isEnded == false) throw P2pError("busy", "A session is already running")
      starting = true
    }
    emit(mapOf("type" to "state", "role" to "sender", "state" to "starting"))
    try {
      return startLocked(senderName, mode, idleTimeoutMs)
    } catch (e: Throwable) {
      teardown()
      emit(mapOf("type" to "state", "role" to "sender", "state" to "ended"))
      emit(mapOf("type" to "ended", "role" to "sender", "reason" to "error"))
      throw e
    } finally {
      synchronized(lock) { starting = false }
    }
  }

  private fun startLocked(senderName: String, requestedMode: String, idleTimeoutMs: Long?): Map<String, Any?> {
    var fallbackReason: String? = null
    var resolvedMode = requestedMode
    var host: String? = null

    fun startHotspot() {
      val started = hotspot.start(onHotspotStopped = ::onHotspotStopped)
      hotspotStarted = started
      host = networks.hotspotHost()
      resolvedMode = "hotspot"
    }

    fun useLan() {
      val network = networks.wifiNetwork() ?: throw P2pError("lan_unavailable", "The phone is not connected to a Wi-Fi network")
      host = networks.ipv4Of(network) ?: throw P2pError("lan_unavailable", "The Wi-Fi network has no private IPv4 address")
      resolvedMode = "lan"
    }

    when (requestedMode) {
      "hotspot" -> startHotspot()
      "lan" -> useLan()
      "auto" -> try {
        startHotspot()
      } catch (hotspotError: P2pError) {
        fallbackReason = hotspotError.code
        try {
          useLan()
        } catch (_: P2pError) {
          // Neither works: the hotspot's reason is the more useful one.
          throw hotspotError
        }
      }
      else -> throw P2pError("invalid_payload", "Unknown mode $requestedMode")
    }

    val bindHost = host!!
    val serverSocket = ServerSocket()
    try {
      serverSocket.reuseAddress = true
      try {
        serverSocket.bind(InetSocketAddress(InetAddress.getByName(bindHost), 0), 16)
      } catch (e: IOException) {
        if (resolvedMode != "hotspot") throw e
        // The hotspot's address was a guess; listen on every interface (the hotspot network is the only one a stranger can reach).
        serverSocket.bind(InetSocketAddress(0), 16)
      }
    } catch (e: IOException) {
      runCatching { serverSocket.close() }
      throw P2pError(if (resolvedMode == "hotspot") "hotspot_failed" else "lan_unavailable", "Cannot listen: ${e.message}", e)
    }
    val port = serverSocket.localPort

    val sessionId = P2p.generateSessionId()
    val keyBytes = P2p.randomBytes(P2p.SESSION_KEY_BYTES)
    val code = P2p.generateSessionCode()
    val started = hotspotStarted
    val payload = P2p.QrPayload(
      sessionId = sessionId,
      key = Base64Url.encode(keyBytes),
      mode = resolvedMode,
      host = bindHost,
      port = port,
      ssid = started?.ssid,
      passphrase = started?.passphrase,
    )
    val qr = try {
      P2p.encodeQrPayload(payload)
    } catch (e: IllegalArgumentException) {
      runCatching { serverSocket.close() }
      throw P2pError(if (resolvedMode == "hotspot") "hotspot_failed" else "lan_unavailable", "The session cannot be put in a QR code: ${e.message}", e)
    }

    // The session code works on a LAN only: there the NSD record is how the receiver finds the sender.
    if (resolvedMode == "lan") registration = nsd.register(P2p.sessionCodeServiceName(code), port, sessionId)
    val codeUsable = resolvedMode == "lan" && registration != null

    val dir = File(context.cacheDir, "p2p-$sessionId").also { it.mkdirs() }
    tempDir = dir
    // An exception that escapes one of the session's threads would end the app: log it and end the session instead.
    var running: SenderSession? = null
    val onCrash: (Throwable) -> Unit = { error -> running?.fail(error) ?: teardown() }
    val executor = Executors.newCachedThreadPool(P2pThreads.factory("p2p-http", log, onCrash))
    val created = SenderSession(
      SenderSession.Config(
        sessionId = sessionId,
        key = keyBytes,
        senderName = senderName,
        mode = resolvedMode,
        codeUsable = codeUsable,
        idleTimeoutMs = idleTimeoutMs ?: P2p.IDLE_TIMEOUT_MS,
      ),
      ImagePreparer(context),
      dir,
      emit,
      onEnded = { teardown() },
      log = log,
    )
    running = created
    val http = Http.Server(serverSocket, executor, isAuthenticated = created::isAuthorized, log = log) { created.handle(it) }
    val ticker = Executors.newSingleThreadScheduledExecutor(P2pThreads.factory("p2p-tick", log, onCrash))
    ticker.scheduleWithFixedDelay(
      {
        try {
          created.tick()
        } catch (e: Exception) {
          log("The session tick failed", e)
        }
      },
      1,
      1,
      TimeUnit.SECONDS,
    )
    synchronized(lock) {
      session = created
      server = http
      httpExecutor = executor
      scheduler = ticker
    }
    http.start()
    locks.acquire()
    emit(mapOf("type" to "state", "role" to "sender", "state" to "waiting"))

    val info = LinkedHashMap<String, Any?>()
    info["sessionId"] = sessionId
    info["mode"] = resolvedMode
    info["qrPayload"] = qr
    info["code"] = code
    info["codeUsable"] = codeUsable
    info["host"] = bindHost
    info["port"] = port
    if (started != null) {
      info["ssid"] = started.ssid
      info["passphrase"] = started.passphrase
    }
    if (fallbackReason != null) info["fallbackReason"] = fallbackReason
    info["idleDeadline"] = created.idleDeadline
    return info
  }

  private fun onHotspotStopped() {
    val current = synchronized(lock) { session } ?: return
    if (current.isEnded) return
    emit(mapOf("type" to "error", "code" to "hotspot_failed", "message" to "The system stopped the hotspot", "fatal" to true))
    current.end("error")
  }

  fun setManifest(quality: String, rawItems: List<Map<String, Any?>>) {
    if (quality != "original" && quality != "long2048") throw P2pError("invalid_payload", "Unknown quality $quality")
    val current = synchronized(lock) { session } ?: throw P2pError("session_ended", "No session is running")
    current.setManifest(quality, SourceItem.parseAll(rawItems))
  }

  fun approveJoin(requestId: String, allow: Boolean) {
    val current = synchronized(lock) { session } ?: throw P2pError("session_ended", "No session is running")
    current.approveJoin(requestId, allow)
  }

  /** Ends the session and releases everything. Idempotent. */
  fun end() {
    val current = synchronized(lock) { session }
    if (current != null) current.end("ended") else teardown()
  }

  /** Stops the server, the NSD record, the hotspot, the locks and the timers; deletes the temp files. Idempotent. */
  private fun teardown() {
    var http: Http.Server? = null
    var pool: ExecutorService? = null
    var ticker: ScheduledExecutorService? = null
    var hot: Hotspot.Started? = null
    var reg: Nsd.Registration? = null
    var dir: File? = null
    synchronized(lock) {
      http = server
      pool = httpExecutor
      ticker = scheduler
      hot = hotspotStarted
      reg = registration
      dir = tempDir
      server = null
      httpExecutor = null
      scheduler = null
      hotspotStarted = null
      registration = null
      tempDir = null
      session = null
    }
    http?.stop()
    pool?.shutdownNow()
    ticker?.shutdownNow()
    nsd.unregister(reg)
    hot?.let { hotspot.stop(it) }
    locks.release()
    dir?.deleteRecursively()
    onFinished()
  }
}
