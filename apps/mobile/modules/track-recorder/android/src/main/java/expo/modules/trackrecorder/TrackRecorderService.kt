package expo.modules.trackrecorder

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.location.LocationRequest
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.SystemClock
import android.util.Log
import java.util.concurrent.Executor

/** Hands new points to the JS module while it is alive. Null while the JS runtime is gone. */
object TrackEvents {
  @Volatile
  var sink: ((tripId: String, points: List<TrackPoint>) -> Unit)? = null

  fun emit(tripId: String, points: List<TrackPoint>) {
    try {
      sink?.invoke(tripId, points)
    } catch (e: Exception) {
      // The JS side may be shutting down; the points are in the buffer either way.
      Log.w(TAG, "Could not deliver points to JS", e)
    }
  }

  private const val TAG = "TrackRecorder"
}

/**
 * The foreground service that records the route (`foregroundServiceType="location"`). It is
 * started by the module from the foreground, on the user's action, and keeps the process alive
 * with a persistent notification. Only the foreground location permission is needed.
 *
 * Every accepted point is appended to the file buffer first and then offered to JS as an event,
 * so nothing depends on the JS runtime being alive. Recorder state lives in `RecorderStore`.
 *
 * START_STICKY: when the system kills the process it restarts the service with a null intent, and
 * the service resumes from the stored session. If the restart is refused (Android 12+ can refuse
 * to enter the foreground from the background) the service stops and the session stays `wanted`,
 * which the app reports as interrupted the next time it opens.
 *
 * All recording state is touched on the service's own looper thread, never on the main thread.
 */
class TrackRecorderService : Service() {
  private lateinit var thread: HandlerThread
  private lateinit var handler: Handler
  private lateinit var executor: Executor
  private lateinit var locationManager: LocationManager
  private lateinit var store: RecorderStore
  private lateinit var buffer: PointBuffer

  // The fields below belong to the looper thread.
  private var options: RecorderOptions? = null
  private var filter: PointFilter? = null
  private var pointCount = 0L
  private var escalated = false
  private var lastCallbackAt = 0L

  private val listener = object : LocationListener {
    override fun onLocationChanged(location: Location) {
      onFix(location)
    }

    override fun onProviderEnabled(provider: String) {
      handler.post { registerUpdates() }
    }

    override fun onProviderDisabled(provider: String) {}
  }

  /** Adds every provider when the chosen one has been silent for too long. */
  private val watchdog = object : Runnable {
    override fun run() {
      if (options == null) return
      if (!escalated && SystemClock.elapsedRealtime() - lastCallbackAt > SILENCE_BEFORE_ESCALATION_MS) {
        escalated = true
        registerUpdates()
      }
      handler.postDelayed(this, WATCHDOG_PERIOD_MS)
    }
  }

  override fun onCreate() {
    super.onCreate()
    running = true
    store = RecorderStore(this)
    buffer = pointBuffer(this)
    locationManager = getSystemService(LOCATION_SERVICE) as LocationManager
    thread = HandlerThread("track-recorder").also { it.start() }
    handler = Handler(thread.looper)
    executor = Executor { handler.post(it) }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // A null intent is the system restarting the service after it killed the process.
    if (intent == null) store.noteRestart()
    val session = store.load()
    if (session == null) {
      // Stopped meanwhile. A service started with startForegroundService must still enter the
      // foreground, or the system raises an error.
      if (intent != null) enterForeground("", "")
      stopSelf()
      return START_NOT_STICKY
    }
    if (!enterForeground(session.options.notificationTitle, session.options.notificationText)) {
      stopSelf()
      return START_NOT_STICKY
    }
    handler.post { begin(session) }
    return START_STICKY
  }

  override fun onDestroy() {
    running = false
    handler.removeCallbacksAndMessages(null)
    try {
      locationManager.removeUpdates(listener)
    } catch (e: Exception) {
      Log.w(TAG, "removeUpdates failed", e)
    }
    thread.quitSafely()
    stopForeground(STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }

  private fun enterForeground(title: String, text: String): Boolean = try {
    startForeground(NOTIFICATION_ID, buildNotification(title, text), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
    true
  } catch (e: RuntimeException) {
    // For example ForegroundServiceStartNotAllowedException after a restart in the background, or
    // a SecurityException when the location permission was revoked.
    Log.w(TAG, "Could not enter the foreground", e)
    false
  }

  private fun buildNotification(title: String, text: String): Notification {
    val manager = getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ID, title.ifEmpty { CHANNEL_ID }, NotificationManager.IMPORTANCE_LOW),
    )
    val builder = Notification.Builder(this, CHANNEL_ID)
      .setSmallIcon(android.R.drawable.ic_menu_mylocation)
      .setContentTitle(title)
      .setContentText(text)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setCategory(Notification.CATEGORY_SERVICE)
    val launch = packageManager.getLaunchIntentForPackage(packageName)
    if (launch != null) {
      builder.setContentIntent(
        PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
      )
    }
    if (Build.VERSION.SDK_INT >= 31) {
      // Android 12 would delay the notification of a foreground service by up to 10 seconds.
      builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    }
    return builder.build()
  }

  // Looper thread from here on.

  private fun begin(session: RecorderStore.Session) {
    val o = session.options
    options = o
    pointCount = session.pointCount
    filter = PointFilter(o.minIntervalMs, o.minDistanceM, o.maxAccuracyM, o.heartbeatMs, System.currentTimeMillis())
    escalated = false
    lastCallbackAt = SystemClock.elapsedRealtime()
    handler.removeCallbacks(watchdog)
    registerUpdates()
    handler.postDelayed(watchdog, WATCHDOG_PERIOD_MS)
  }

  private fun registerUpdates() {
    val o = options ?: return
    try {
      locationManager.removeUpdates(listener)
    } catch (e: Exception) {
      Log.w(TAG, "removeUpdates failed", e)
    }
    val plan = ProviderSelection.plan(Build.VERSION.SDK_INT, locationManager.getProviders(true).toSet(), escalated)
    var registered = 0
    var refused = false
    for (provider in plan) {
      try {
        request(provider, o)
        registered++
      } catch (e: SecurityException) {
        // For example GPS and fused need the fine location permission; the user may have granted only coarse.
        Log.w(TAG, "Location provider $provider refused", e)
        refused = true
      } catch (e: IllegalArgumentException) {
        Log.w(TAG, "Location provider $provider unavailable", e)
      }
    }
    if (registered == 0 && refused && !escalated) {
      // Try the providers that need less permission.
      escalated = true
      registerUpdates()
    }
  }

  @SuppressLint("MissingPermission")
  private fun request(provider: String, o: RecorderOptions) {
    if (Build.VERSION.SDK_INT >= 31) {
      val quality = if (provider == ProviderSelection.NETWORK) {
        LocationRequest.QUALITY_BALANCED_POWER_ACCURACY
      } else {
        LocationRequest.QUALITY_HIGH_ACCURACY
      }
      val request = LocationRequest.Builder(o.minIntervalMs)
        .setMinUpdateIntervalMillis(o.minIntervalMs)
        .setMinUpdateDistanceMeters(0f)
        .setQuality(quality)
        .build()
      locationManager.requestLocationUpdates(provider, request, executor, listener)
    } else {
      // The distance is filtered in PointFilter so that the heartbeat point still arrives while standing still.
      locationManager.requestLocationUpdates(provider, o.minIntervalMs, 0f, listener, handler.looper)
    }
  }

  private fun onFix(location: Location) {
    val o = options ?: return
    val f = filter ?: return
    lastCallbackAt = SystemClock.elapsedRealtime()
    val point = TrackPoint(
      t = if (location.time > 0) location.time else System.currentTimeMillis(),
      lat = location.latitude,
      lng = location.longitude,
      accuracyM = if (location.hasAccuracy()) TrackPoint.widen(location.accuracy) else null,
      altitudeM = if (location.hasAltitude()) location.altitude else null,
      speedMps = if (location.hasSpeed()) TrackPoint.widen(location.speed) else null,
    )
    if (!f.accept(point)) return
    try {
      buffer.append(o.tripId, listOf(point))
    } catch (e: java.io.IOException) {
      Log.w(TAG, "Could not buffer a point", e)
      return
    }
    pointCount++
    store.recordPoint(pointCount, point.t)
    TrackEvents.emit(o.tripId, listOf(point))
  }

  companion object {
    private const val TAG = "TrackRecorder"
    private const val CHANNEL_ID = "track-recorder"
    private const val NOTIFICATION_ID = 7301
    private const val WATCHDOG_PERIOD_MS = 60_000L
    private const val SILENCE_BEFORE_ESCALATION_MS = 120_000L

    /** True while the service is alive in this process. The module also sets it just before starting the service. */
    @Volatile
    var running = false
  }
}
