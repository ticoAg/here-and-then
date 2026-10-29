package expo.modules.p2ptransfer

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import java.net.Inet4Address
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** NSD (mDNS) registration of a LAN session and discovery by the session code (docs/tech-stack.md 7.5). */
class Nsd(context: Context) {
  private val appContext = context.applicationContext
  private val manager = appContext.getSystemService(NsdManager::class.java)
  private val wifi = appContext.getSystemService(WifiManager::class.java)
  private var multicastLock: WifiManager.MulticastLock? = null

  private fun acquireMulticast() {
    if (multicastLock?.isHeld == true) return
    multicastLock = wifi?.createMulticastLock("hereandthen-p2p")?.apply {
      setReferenceCounted(false)
      acquire()
    }
  }

  private fun releaseMulticast() {
    runCatching { multicastLock?.takeIf { it.isHeld }?.release() }
    multicastLock = null
  }

  class Registration internal constructor(internal val listener: NsdManager.RegistrationListener, val name: String)

  /** Registers `_hereandthen._tcp` under `serviceName`; returns null if the system refuses (the code then cannot be used). */
  fun register(serviceName: String, port: Int, sessionId: String): Registration? {
    val nsd = manager ?: return null
    acquireMulticast()
    val info = NsdServiceInfo().apply {
      this.serviceName = serviceName
      serviceType = P2p.NSD_SERVICE_TYPE
      setPort(port)
      setAttribute("v", P2p.PROTOCOL_VERSION.toString())
      setAttribute("sid", sessionId)
    }
    val latch = CountDownLatch(1)
    var registeredName: String? = null
    val listener = object : NsdManager.RegistrationListener {
      override fun onServiceRegistered(serviceInfo: NsdServiceInfo) {
        registeredName = serviceInfo.serviceName
        latch.countDown()
      }

      override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
        latch.countDown()
      }

      override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) {}

      override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {}
    }
    try {
      nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, listener)
    } catch (_: RuntimeException) {
      releaseMulticast()
      return null
    }
    latch.await(5, TimeUnit.SECONDS)
    val name = registeredName
    if (name == null) {
      runCatching { nsd.unregisterService(listener) }
      releaseMulticast()
      return null
    }
    return Registration(listener, name)
  }

  fun unregister(registration: Registration?) {
    if (registration != null) runCatching { manager?.unregisterService(registration.listener) }
    releaseMulticast()
  }

  class Found(val host: String, val port: Int, val sessionId: String?)

  /**
   * Looks for the LAN session whose instance name is `serviceName` (it may carry a " (2)" suffix
   * when the name was taken) and resolves it. Throws `peer_not_found` after `timeoutMs`.
   */
  @Suppress("DEPRECATION")
  fun discover(serviceName: String, timeoutMs: Long, token: CancelToken): Found {
    val nsd = manager ?: throw P2pError("peer_not_found", "NSD is not available")
    acquireMulticast()
    val latch = CountDownLatch(1)
    var found: Found? = null
    var resolving = false
    lateinit var discovery: NsdManager.DiscoveryListener

    fun tryResolve(info: NsdServiceInfo) {
      synchronized(this) {
        if (resolving || found != null) return
        resolving = true
      }
      val resolveListener = object : NsdManager.ResolveListener {
        override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
          synchronized(this@Nsd) { resolving = false }
        }

        override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
          val address = if (Build.VERSION.SDK_INT >= 34) {
            serviceInfo.hostAddresses.filterIsInstance<Inet4Address>().firstOrNull()
          } else {
            serviceInfo.host as? Inet4Address
          }
          val host = address?.hostAddress
          val sid = serviceInfo.attributes["sid"]?.let { String(it, Charsets.UTF_8) }
          if (host != null && P2p.isPrivateIPv4(host) && serviceInfo.port in 1..65_535) {
            found = Found(host, serviceInfo.port, sid)
            latch.countDown()
          } else {
            synchronized(this@Nsd) { resolving = false }
          }
        }
      }
      try {
        nsd.resolveService(info, resolveListener)
      } catch (_: RuntimeException) {
        synchronized(this) { resolving = false }
      }
    }

    discovery = object : NsdManager.DiscoveryListener {
      override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
        latch.countDown()
      }

      override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}

      override fun onDiscoveryStarted(serviceType: String) {}

      override fun onDiscoveryStopped(serviceType: String) {}

      override fun onServiceFound(serviceInfo: NsdServiceInfo) {
        if (serviceInfo.serviceType.startsWith(P2p.NSD_SERVICE_TYPE) && serviceInfo.serviceName.startsWith(serviceName)) {
          tryResolve(serviceInfo)
        }
      }

      override fun onServiceLost(serviceInfo: NsdServiceInfo) {}
    }
    token.onCancel { latch.countDown() }
    try {
      nsd.discoverServices(P2p.NSD_SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, discovery)
      latch.await(timeoutMs, TimeUnit.MILLISECONDS)
    } finally {
      runCatching { nsd.stopServiceDiscovery(discovery) }
      releaseMulticast()
    }
    token.check()
    return found ?: throw P2pError("peer_not_found", "No sender with that code answered")
  }
}
