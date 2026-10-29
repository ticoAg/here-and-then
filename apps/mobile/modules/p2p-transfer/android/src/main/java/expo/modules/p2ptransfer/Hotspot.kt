package expo.modules.p2ptransfer

import android.content.Context
import android.net.wifi.SoftApConfiguration
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** The sender's local-only hotspot (`WifiManager.startLocalOnlyHotspot`). */
class Hotspot(context: Context, private val networks: WifiNetworks) {
  private val wifi = context.applicationContext.getSystemService(WifiManager::class.java)

  class Started(val ssid: String, val passphrase: String, internal val reservation: WifiManager.LocalOnlyHotspotReservation)

  /**
   * Starts the hotspot and waits for it (at most `P2P_HOTSPOT_START_TIMEOUT_MS`). `onStopped` is
   * called if the system stops it later (the user turned tethering on, the Wi-Fi off, ...).
   * Rejects `permission_denied`, `hotspot_unavailable` (no Wi-Fi, Wi-Fi off, location off before
   * Android 13) or `hotspot_failed`.
   */
  @Suppress("DEPRECATION")
  fun start(onHotspotStopped: () -> Unit): Started {
    val manager = wifi
    if (manager == null || !networks.hasWifiHardware()) throw P2pError("hotspot_unavailable", "This phone has no Wi-Fi")
    if (!networks.hasPermission(NetworkRules.requiredPermission(Build.VERSION.SDK_INT))) {
      throw P2pError("permission_denied", "The nearby-devices (or location) permission is missing")
    }
    if (!manager.isWifiEnabled) throw P2pError("hotspot_unavailable", "Wi-Fi is off")
    if (Build.VERSION.SDK_INT < 33 && !networks.isLocationEnabled()) {
      throw P2pError("hotspot_unavailable", "Location services are off, which a hotspot needs before Android 13")
    }

    val latch = CountDownLatch(1)
    var reservation: WifiManager.LocalOnlyHotspotReservation? = null
    var failure: P2pError? = null
    var running = false
    val callback = object : WifiManager.LocalOnlyHotspotCallback() {
      override fun onStarted(r: WifiManager.LocalOnlyHotspotReservation) {
        reservation = r
        running = true
        latch.countDown()
      }

      override fun onStopped() {
        if (running) onHotspotStopped()
        running = false
      }

      override fun onFailed(reason: Int) {
        failure = NetworkRules.hotspotFailure(reason)
        latch.countDown()
      }
    }
    try {
      manager.startLocalOnlyHotspot(callback, Handler(Looper.getMainLooper()))
    } catch (e: SecurityException) {
      throw P2pError("permission_denied", "The system refused the hotspot: ${e.message}", e)
    } catch (e: IllegalStateException) {
      throw P2pError("hotspot_failed", "The hotspot could not start: ${e.message}", e)
    }
    if (!latch.await(P2p.HOTSPOT_START_TIMEOUT_MS, TimeUnit.MILLISECONDS)) {
      // A late onStarted would leave a hotspot nobody uses: close it when it arrives.
      Handler(Looper.getMainLooper()).postDelayed({ runCatching { reservation?.close() } }, 30_000)
      throw P2pError("hotspot_failed", "The hotspot did not start in ${P2p.HOTSPOT_START_TIMEOUT_MS / 1000} seconds")
    }
    failure?.let { throw it }
    val granted = reservation ?: throw P2pError("hotspot_failed", "The hotspot did not start")
    val config = granted.softApConfiguration
    val ssid = ssidOf(config)
    val passphrase = config.passphrase
    if (ssid.isNullOrEmpty() || passphrase.isNullOrEmpty()) {
      runCatching { granted.close() }
      throw P2pError("hotspot_failed", "The hotspot has no SSID or passphrase")
    }
    return Started(ssid, passphrase, granted)
  }

  @Suppress("DEPRECATION")
  private fun ssidOf(config: SoftApConfiguration): String? {
    if (Build.VERSION.SDK_INT >= 33) {
      val bytes = config.wifiSsid?.bytes
      if (bytes != null) return String(bytes, Charsets.UTF_8)
    }
    return config.ssid?.removeSurrounding("\"")
  }

  fun stop(started: Started) {
    runCatching { started.reservation.close() }
  }
}
