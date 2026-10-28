package expo.modules.trackrecorder

import android.Manifest
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Recording needs the foreground location permission, which the app must obtain first. */
class LocationPermissionException :
  CodedException("The location permission is required to record a track", null)

/**
 * JS surface of the track recorder. JS is the only database writer: this module starts and stops
 * the service, reports its state, and hands over the points the service buffered (`drainPoints`,
 * then `acknowledgePoints` once they are stored). New points also arrive as `onPoints` events
 * while the app is alive.
 */
class TrackRecorderModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("TrackRecorder")

    Events("onPoints")

    OnCreate {
      TrackEvents.sink = { tripId, points ->
        sendEvent("onPoints", mapOf("tripId" to tripId, "points" to points.map { it.toJs() }))
      }
    }

    OnDestroy {
      TrackEvents.sink = null
    }

    AsyncFunction("start") { tripId: String, notificationTitle: String, notificationText: String,
      minIntervalMs: Double, minDistanceM: Double, maxAccuracyM: Double, heartbeatMs: Double ->
      startRecording(
        RecorderOptions.create(
          tripId, notificationTitle, notificationText, minIntervalMs, minDistanceM, maxAccuracyM, heartbeatMs,
        ),
      )
    }

    AsyncFunction("stop") { -> stopRecording() }

    AsyncFunction("getStatus") { -> status() }

    AsyncFunction("drainPoints") { ->
      pointBuffer(context).readGrouped().map { (tripId, points) ->
        mapOf("tripId" to tripId, "points" to points.map { it.toJs() })
      }
    }

    AsyncFunction("acknowledgePoints") { tripId: String, upToT: Double -> acknowledge(tripId, upToT.toLong()) }

    // Resolves with whether notifications are allowed afterwards. Recording works either way.
    AsyncFunction("requestNotificationPermission") { promise: Promise -> askForNotifications(promise) }

    AsyncFunction("getBattery") { -> battery() }

    AsyncFunction("getBatteryOptimization") { -> batteryOptimization() }

    AsyncFunction("getDeviceInfo") { -> deviceInfo() }

    AsyncFunction("openBatteryOptimizationSettings") { -> openBatterySettings() }
  }

  private fun hasLocationPermission(): Boolean =
    context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
      context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

  private fun startRecording(options: RecorderOptions) {
    // A location foreground service without the permission throws SecurityException on Android 14+.
    if (!hasLocationPermission()) throw LocationPermissionException()
    RecorderStore(context).begin(options, System.currentTimeMillis())
    // Set before the service exists so that getStatus right after start does not report an interruption.
    TrackRecorderService.running = true
    try {
      context.startForegroundService(Intent(context, TrackRecorderService::class.java))
    } catch (e: RuntimeException) {
      TrackRecorderService.running = false
      RecorderStore(context).end()
      throw e
    }
  }

  private fun stopRecording() {
    // Clear the intent first: a service restarted by the system meanwhile must find nothing to resume.
    RecorderStore(context).end()
    context.stopService(Intent(context, TrackRecorderService::class.java))
    TrackRecorderService.running = false
  }

  private fun status(): Map<String, Any?> {
    val store = RecorderStore(context)
    val session = store.load()
    val running = TrackRecorderService.running
    return mapOf(
      "state" to (if (session != null && running) "recording" else "idle"),
      "tripId" to session?.options?.tripId,
      "startedAt" to session?.startedAt,
      "pointCount" to (session?.pointCount ?: 0L),
      "lastPointAt" to session?.lastPointAt,
      // Wanted but not running: killed by the system, or the restart was refused.
      "interrupted" to (session != null && !running),
      "restartCount" to store.restartCount(),
    )
  }

  private fun acknowledge(tripId: String, upToT: Long) {
    pointBuffer(context).acknowledge(tripId, upToT)
  }

  private fun notificationsAllowed(): Boolean =
    context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()

  private fun askForNotifications(promise: Promise) {
    if (Build.VERSION.SDK_INT < 33 || notificationsAllowed()) {
      promise.resolve(notificationsAllowed())
      return
    }
    val permissions = appContext.permissions ?: throw Exceptions.PermissionsModuleNotFound()
    permissions.askForPermissions(
      { promise.resolve(notificationsAllowed()) },
      Manifest.permission.POST_NOTIFICATIONS,
    )
  }

  private fun battery(): Map<String, Any?> {
    val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
    val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
    val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
    return mapOf(
      "level" to BatteryLogic.fraction(level, scale),
      "charging" to BatteryLogic.isCharging(status),
    )
  }

  private fun deviceInfo(): Map<String, Any?> = mapOf(
    "manufacturer" to BatteryLogic.manufacturerKey(Build.MANUFACTURER),
    "model" to Build.MODEL,
    "apiLevel" to Build.VERSION.SDK_INT,
  )

  private fun batteryOptimization(): Map<String, Any?> {
    val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    return mapOf(
      "status" to (if (power.isIgnoringBatteryOptimizations(context.packageName)) "exempt" else "optimized"),
      "manufacturer" to BatteryLogic.manufacturerKey(Build.MANUFACTURER),
    )
  }

  /**
   * Opens the list of apps where battery optimization can be switched off. The alternative,
   * ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, would show a one-tap dialog but needs the
   * REQUEST_IGNORE_BATTERY_OPTIMIZATIONS permission, which Google Play restricts to apps whose
   * core function breaks under battery optimization; a route recorder is a borderline case, and
   * the plain settings list needs no permission and no policy review. The user finds the app in
   * that list; the in-app guide explains how. Falls back to the app's own settings page.
   */
  private fun openBatterySettings() {
    val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}"))
    if (!launch(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))) launch(fallback)
  }

  private fun launch(intent: Intent): Boolean = try {
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    (appContext.currentActivity ?: context).startActivity(intent)
    true
  } catch (e: ActivityNotFoundException) {
    false
  }
}
