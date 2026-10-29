package expo.modules.p2ptransfer

import android.content.Context
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiNetworkSpecifier
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.Looper
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.net.SocketFactory

/** Wi-Fi state and the Wi-Fi network a LAN session lives on. */
class WifiNetworks(context: Context) {
  private val appContext = context.applicationContext
  private val connectivity = appContext.getSystemService(ConnectivityManager::class.java)
  private val wifi = appContext.getSystemService(WifiManager::class.java)

  fun hasWifiHardware(): Boolean = appContext.packageManager.hasSystemFeature(PackageManager.FEATURE_WIFI)

  fun isWifiEnabled(): Boolean = wifi?.isWifiEnabled == true

  fun isLocationEnabled(): Boolean = try {
    appContext.getSystemService(LocationManager::class.java)?.isLocationEnabled == true
  } catch (_: RuntimeException) {
    false
  }

  fun hasPermission(permission: String): Boolean = appContext.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

  /** The connected Wi-Fi network (not a VPN over it), or null. The default network may be cellular when the Wi-Fi has no internet. */
  @Suppress("DEPRECATION")
  fun wifiNetwork(): Network? {
    val cm = connectivity ?: return null
    fun isWifi(n: Network): Boolean {
      val caps = cm.getNetworkCapabilities(n) ?: return false
      return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
    }
    cm.activeNetwork?.takeIf(::isWifi)?.let { return it }
    return cm.allNetworks.firstOrNull(::isWifi)
  }

  fun isWifiConnected(): Boolean = wifiNetwork() != null

  /** The private IPv4 address of `network`, or null. */
  fun ipv4Of(network: Network): String? {
    val props = connectivity?.getLinkProperties(network) ?: return null
    return props.linkAddresses.map { it.address }.filterIsInstance<Inet4Address>()
      .map { it.hostAddress }.firstOrNull { it != null && P2p.isPrivateIPv4(it) }
  }

  /** The interface name the phone uses as a Wi-Fi client, if connected. */
  fun clientInterface(): String? = wifiNetwork()?.let { connectivity?.getLinkProperties(it)?.interfaceName }

  /** The address a local-only hotspot listens on, polled for a moment because the interface comes up after the callback. */
  fun hotspotHost(): String {
    repeat(12) {
      val client = clientInterface()
      val candidates = try {
        NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback }.flatMap { nif ->
          nif.inetAddresses.toList().filterIsInstance<Inet4Address>().mapNotNull { a ->
            a.hostAddress?.let { NetworkRules.Candidate(nif.name, it) }
          }
        }
      } catch (_: java.net.SocketException) {
        emptyList()
      }
      NetworkRules.pickHotspotHost(candidates, client)?.let { return it }
      Thread.sleep(250)
    }
    return NetworkRules.FALLBACK_HOTSPOT_HOST
  }

  /** A socket factory that sends over `network` only, or the plain one. */
  fun socketFactory(network: Network?): SocketFactory = network?.socketFactory ?: SocketFactory.getDefault()

  companion object {
    /** Connects with retries: right after joining a hotspot the route can take a second to come up. */
    fun connector(factory: SocketFactory, isCancelled: () -> Boolean, patienceMs: Long = 15_000): (String, Int, Int) -> Socket = { host, port, timeoutMs ->
      val deadline = System.nanoTime() + patienceMs * 1_000_000
      var last: java.io.IOException? = null
      var result: Socket? = null
      while (result == null) {
        if (isCancelled()) throw java.io.IOException("cancelled")
        val socket = factory.createSocket()
        try {
          socket.connect(InetSocketAddress(host, port), timeoutMs)
          result = socket
        } catch (e: java.io.IOException) {
          last = e
          try {
            socket.close()
          } catch (_: java.io.IOException) {
          }
          if (System.nanoTime() > deadline) throw e
          Thread.sleep(500)
        }
      }
      result
    }
  }
}

/** Joins the sender's local-only hotspot with `WifiNetworkSpecifier` and keeps the request alive until [release]. */
class WifiJoiner(context: Context) {
  private val connectivity = context.applicationContext.getSystemService(ConnectivityManager::class.java)

  class Joined(val network: Network, internal val callback: ConnectivityManager.NetworkCallback)

  /**
   * Shows the system "connect to" dialog and waits for the association. The returned [Joined]
   * binds only the receiver's own sockets (`network.socketFactory`): nothing is bound process-wide.
   * `onNetworkLost` is called if the network goes away later.
   */
  fun join(ssid: String, passphrase: String, timeoutMs: Long, token: CancelToken, onNetworkLost: () -> Unit): Joined {
    val cm = connectivity ?: throw P2pError("wifi_join_failed", "No connectivity service")
    val specifier = WifiNetworkSpecifier.Builder().setSsid(ssid).setWpa2Passphrase(passphrase).build()
    val request = NetworkRequest.Builder()
      .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
      .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
      .setNetworkSpecifier(specifier)
      .build()
    val latch = CountDownLatch(1)
    var network: Network? = null
    var failure: P2pError? = null
    val started = System.nanoTime()
    val callback = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(n: Network) {
        network = n
        latch.countDown()
      }

      override fun onUnavailable() {
        failure = NetworkRules.wifiJoinFailure((System.nanoTime() - started) / 1_000_000, timeoutMs)
        latch.countDown()
      }

      override fun onLost(n: Network) {
        if (network == n) onNetworkLost()
      }
    }
    try {
      cm.requestNetwork(request, callback, Handler(Looper.getMainLooper()), timeoutMs.toInt())
    } catch (e: SecurityException) {
      throw P2pError("permission_denied", "The system refused the Wi-Fi request: ${e.message}", e)
    } catch (e: RuntimeException) {
      throw P2pError("wifi_join_failed", "The Wi-Fi request failed: ${e.message}", e)
    }
    token.onCancel { latch.countDown() }
    try {
      while (!latch.await(250, TimeUnit.MILLISECONDS)) {
        if (token.isCancelled) break
      }
    } catch (e: InterruptedException) {
      Thread.currentThread().interrupt()
    }
    val joined = network
    if (token.isCancelled) {
      runCatching { cm.unregisterNetworkCallback(callback) }
      throw P2pError("cancelled", "Cancelled")
    }
    if (joined == null) {
      runCatching { cm.unregisterNetworkCallback(callback) }
      throw failure ?: NetworkRules.wifiJoinFailure(timeoutMs, timeoutMs)
    }
    return Joined(joined, callback)
  }

  fun release(joined: Joined) {
    runCatching { connectivity?.unregisterNetworkCallback(joined.callback) }
  }
}

/** A flag with listeners, used to cancel blocking joins and discoveries from another thread. */
class CancelToken {
  @Volatile var isCancelled = false
    private set
  private val listeners = ArrayList<() -> Unit>()

  fun cancel() {
    val toRun = synchronized(listeners) {
      isCancelled = true
      listeners.toList().also { listeners.clear() }
    }
    toRun.forEach { runCatching(it) }
  }

  fun onCancel(listener: () -> Unit) {
    val runNow = synchronized(listeners) {
      if (isCancelled) true else {
        listeners.add(listener)
        false
      }
    }
    if (runNow) listener()
  }

  fun check() {
    if (isCancelled) throw P2pError("cancelled", "Cancelled")
  }
}
