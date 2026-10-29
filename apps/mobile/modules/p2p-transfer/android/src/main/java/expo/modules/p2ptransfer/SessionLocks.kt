package expo.modules.p2ptransfer

import android.app.Activity
import android.content.Context
import android.net.wifi.WifiManager
import android.os.PowerManager
import android.view.WindowManager

/**
 * What a session holds while it lives (docs/tech-stack.md 7.5): the screen on (a window flag on
 * the current activity), a Wi-Fi lock, and a CPU wake lock. All released together, idempotently.
 */
class SessionLocks(context: Context, private val activity: () -> Activity?) {
  private val appContext = context.applicationContext
  private var wifiLock: WifiManager.WifiLock? = null
  private var cpuLock: PowerManager.WakeLock? = null
  private var screenActivity: Activity? = null

  @Synchronized
  fun acquire() {
    runCatching {
      wifiLock = appContext.getSystemService(WifiManager::class.java)
        ?.createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "hereandthen-p2p")
        ?.apply {
          setReferenceCounted(false)
          acquire()
        }
    }
    runCatching {
      cpuLock = appContext.getSystemService(PowerManager::class.java)
        ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "hereandthen:p2p")
        ?.apply {
          setReferenceCounted(false)
          // Bounded: a session that is forgotten cannot keep the CPU awake for ever.
          acquire(P2p.IDLE_TIMEOUT_MS + 5 * 60_000)
        }
    }
    val current = activity()
    if (current != null) {
      screenActivity = current
      current.runOnUiThread { current.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
    }
  }

  @Synchronized
  fun release() {
    runCatching { wifiLock?.takeIf { it.isHeld }?.release() }
    runCatching { cpuLock?.takeIf { it.isHeld }?.release() }
    wifiLock = null
    cpuLock = null
    screenActivity?.let { a -> runCatching { a.runOnUiThread { a.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) } } }
    screenActivity = null
  }
}
