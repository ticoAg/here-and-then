package expo.modules.p2ptransfer

import android.app.Activity
import android.content.Context
import android.os.Build
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * The receiver on a real phone: joins the hotspot (`WifiNetworkSpecifier`, sockets bound to that
 * network) or the LAN, discovers the sender by its code, and runs a [ReceiverSession]. Blocking
 * calls; the module runs them off the JS thread. One join / download at a time.
 */
class ReceiverRuntime(
  private val context: Context,
  private val networks: WifiNetworks,
  private val emit: (Map<String, Any?>) -> Unit,
  activity: () -> Activity?,
) {
  private val joiner = WifiJoiner(context)
  private val nsd = Nsd(context)
  private val locks = SessionLocks(context, activity)
  private val lock = Any()

  private var token: CancelToken? = null
  private var session: ReceiverSession? = null
  private var client: Http.Client? = null
  private var joined: WifiJoiner.Joined? = null
  private var busy = false

  /** The sender's hotspot went away: whatever the call that was running then reports, it is `network_lost`, not a cancel. */
  @Volatile private var networkLost = false

  /** The same receiver keeps the same client id for a session, so it can come back while the sender still remembers it. */
  private val clientIds = ConcurrentHashMap<String, String>()

  private val deviceName: String
    get() = P2p.sanitizeName(Build.MODEL ?: "").ifEmpty { "Phone" }

  private fun begin(): CancelToken {
    synchronized(lock) {
      if (busy) throw P2pError("busy", "A join or download is already running")
      busy = true
      return CancelToken().also { token = it }
    }
  }

  private fun clientIdFor(sessionId: String): String = clientIds.getOrPut(sessionId) { Base64Url.encode(P2p.randomBytes(16)) }

  /** `joinWithQr`: decodes the payload (again), joins the hotspot if there is one, and announces to the sender. */
  fun joinWithQr(text: String): Map<String, Any?> {
    val cancel = begin()
    networkLost = false
    emit(mapOf("type" to "state", "role" to "receiver", "state" to "starting"))
    try {
      val payload = when (val decoded = P2p.decodeQrPayload(text)) {
        is P2p.QrDecode.Ok -> decoded.payload
        is P2p.QrDecode.Failed -> throw P2pError(if (decoded.reason == "unsupported_version") "version_unsupported" else "invalid_payload", "QR: ${decoded.reason}")
      }
      var network: android.net.Network? = null
      if (payload.mode == "hotspot") {
        if (!networks.hasPermission(NetworkRules.requiredPermission(Build.VERSION.SDK_INT))) {
          throw P2pError("permission_denied", "The nearby-devices (or location) permission is missing")
        }
        emit(mapOf("type" to "joinPhase", "phase" to "connectingWifi"))
        val result = joiner.join(payload.ssid!!, payload.passphrase!!, P2p.WIFI_JOIN_TIMEOUT_MS, cancel) {
          networkLost = true
          emit(mapOf("type" to "error", "code" to "network_lost", "message" to "The sender's hotspot went away", "fatal" to true))
          cancelRunning()
        }
        synchronized(lock) { joined = result }
        network = result.network
      } else {
        network = networks.wifiNetwork() ?: throw P2pError("lan_unavailable", "The phone is not connected to a Wi-Fi network")
      }
      val http = newClient(payload.host, payload.port, network, cancel)
      val receiver = ReceiverSession(
        payload.sessionId,
        Base64Url.decode(payload.key)!!,
        payload.mode,
        http,
        clientIdFor(payload.sessionId),
        deviceName,
        emit,
      )
      synchronized(lock) { session = receiver }
      locks.acquire()
      val result = receiver.join()
      emit(mapOf("type" to "state", "role" to "receiver", "state" to "connected"))
      return result.toMap()
    } catch (e: Throwable) {
      val actual = lostAware(e)
      fail(actual)
      throw actual
    } finally {
      finishCall()
    }
  }

  /** `joinWithCode`: NSD discovery, the pairing handshake with the sender's approval, then the same join. */
  fun joinWithCode(input: String): Map<String, Any?> {
    val cancel = begin()
    networkLost = false
    emit(mapOf("type" to "state", "role" to "receiver", "state" to "starting"))
    try {
      val code = P2p.normalizeSessionCode(input) ?: throw P2pError("invalid_payload", "The code is 8 digits")
      val network = networks.wifiNetwork() ?: throw P2pError("lan_unavailable", "The phone is not connected to a Wi-Fi network")
      emit(mapOf("type" to "joinPhase", "phase" to "discovering"))
      val found = nsd.discover(P2p.sessionCodeServiceName(code), P2p.DISCOVERY_TIMEOUT_MS, cancel)
      val sessionId = found.sessionId
      if (!P2p.isSessionId(sessionId)) throw P2pError("invalid_payload", "The sender announced no session id")
      val http = newClient(found.host, found.port, network, cancel)
      emit(mapOf("type" to "state", "role" to "receiver", "state" to "pairing"))
      val clientId = clientIdFor(sessionId!!)
      val keyBytes = CodePairing.pair(http, sessionId, deviceName, clientId, emit, isCancelled = { cancel.isCancelled })
      val receiver = ReceiverSession(sessionId, keyBytes, "lan", http, clientId, deviceName, emit)
      synchronized(lock) { session = receiver }
      locks.acquire()
      val result = receiver.join()
      emit(mapOf("type" to "state", "role" to "receiver", "state" to "connected"))
      return result.toMap()
    } catch (e: Throwable) {
      val actual = lostAware(e)
      fail(actual)
      throw actual
    } finally {
      finishCall()
    }
  }

  /** `download`: pulls everything into `destDir`; when it returns or fails the receiver's session is over. */
  fun download(destDir: File, skip: Set<String>): Map<String, Any?> {
    val receiver = synchronized(lock) { session } ?: throw P2pError("session_ended", "Join a session first")
    val cancel = begin()
    try {
      val summary = receiver.download(destDir, skip)
      emit(mapOf("type" to "state", "role" to "receiver", "state" to "done"))
      emit(mapOf("type" to "ended", "role" to "receiver", "reason" to "completed"))
      release()
      return summary.toMap()
    } catch (e: Throwable) {
      val actual = lostAware(e)
      fail(actual)
      throw actual
    } finally {
      finishCall()
      cancel.cancel()
    }
  }

  /** `cancel`: stops a join or a download; the sender's session stays up. */
  fun cancel() {
    cancelRunning()
  }

  private fun cancelRunning() {
    val running = synchronized(lock) { token }
    running?.cancel()
    synchronized(lock) { session }?.cancel()
  }

  private fun newClient(host: String, port: Int, network: android.net.Network?, cancel: CancelToken): Http.Client {
    val factory = networks.socketFactory(network)
    val http = Http.Client(host, port, WifiNetworks.connector(factory, { cancel.isCancelled }))
    synchronized(lock) { client = http }
    cancel.onCancel { http.closeAll() }
    return http
  }

  /** A call that the loss of the network cut short reports the loss, not the cancel that cleaned up after it. */
  private fun lostAware(e: Throwable): Throwable =
    if (networkLost && e is P2pError && e.code == "cancelled") P2pError("network_lost", "The sender's hotspot went away", e) else e

  /** A failed or cancelled call: report `ended`, free the network. */
  private fun fail(e: Throwable) {
    val cancelled = e is P2pError && e.code == "cancelled"
    emit(mapOf("type" to "ended", "role" to "receiver", "reason" to if (cancelled) "cancelled" else "error"))
    emit(mapOf("type" to "state", "role" to "receiver", "state" to "ended"))
    release()
  }

  private fun finishCall() {
    synchronized(lock) {
      busy = false
      token = null
    }
  }

  /** Drops the hotspot request (the phone reconnects to its Wi-Fi), the client and the locks. */
  private fun release() {
    val toRelease: WifiJoiner.Joined?
    val http: Http.Client?
    synchronized(lock) {
      toRelease = joined
      http = client
      joined = null
      client = null
      session = null
    }
    http?.closeAll()
    toRelease?.let { joiner.release(it) }
    locks.release()
  }

  /** The session ended elsewhere (the module is destroyed): free everything. */
  fun shutdown() {
    cancelRunning()
    release()
  }
}
