package expo.modules.trackrecorder

import android.content.Context
import java.io.File

/** The point buffer in the app's private files. Module and service open it independently. */
fun pointBuffer(context: Context): PointBuffer =
  PointBuffer(File(context.filesDir, "track-recorder/points.log"))

/**
 * Persistent recorder state, in SharedPreferences. It outlives the process, which is what lets the
 * service resume after the system killed and restarted it (the restart delivers no intent), and
 * lets the app tell "stopped by the user" from "killed by the system".
 *
 * `wanted` is the user's intent: true from `begin` until `end`. A wanted session whose service is
 * not running was interrupted.
 */
class RecorderStore(context: Context) {
  private val prefs = context.getSharedPreferences("track-recorder", Context.MODE_PRIVATE)

  data class Session(
    val options: RecorderOptions,
    val startedAt: Long,
    val pointCount: Long,
    val lastPointAt: Long?,
  )

  /** The session the user wants running, or null when recording was stopped (or never started). */
  fun load(): Session? {
    if (!prefs.getBoolean(WANTED, false)) return null
    val tripId = prefs.getString(TRIP_ID, null) ?: return null
    val options = RecorderOptions(
      tripId = tripId,
      notificationTitle = prefs.getString(TITLE, "") ?: "",
      notificationText = prefs.getString(TEXT, "") ?: "",
      minIntervalMs = prefs.getLong(MIN_INTERVAL_MS, RecorderOptions.DEFAULT_MIN_INTERVAL_MS),
      minDistanceM = prefs.getString(MIN_DISTANCE_M, null)?.toDoubleOrNull() ?: RecorderOptions.DEFAULT_MIN_DISTANCE_M,
      maxAccuracyM = prefs.getString(MAX_ACCURACY_M, null)?.toDoubleOrNull() ?: RecorderOptions.DEFAULT_MAX_ACCURACY_M,
      heartbeatMs = prefs.getLong(HEARTBEAT_MS, RecorderOptions.DEFAULT_HEARTBEAT_MS),
    )
    return Session(
      options = options,
      startedAt = prefs.getLong(STARTED_AT, 0L),
      pointCount = prefs.getLong(POINT_COUNT, 0L),
      lastPointAt = if (prefs.contains(LAST_POINT_AT)) prefs.getLong(LAST_POINT_AT, 0L) else null,
    )
  }

  /**
   * Records that recording is wanted. Starting again for the trip that is already wanted (for
   * example to resume after an interruption) continues its counters; any other trip starts fresh.
   */
  fun begin(options: RecorderOptions, now: Long) {
    val existing = load()
    val continuing = existing != null && existing.options.tripId == options.tripId
    val editor = prefs.edit()
      .putBoolean(WANTED, true)
      .putString(TRIP_ID, options.tripId)
      .putString(TITLE, options.notificationTitle)
      .putString(TEXT, options.notificationText)
      .putLong(MIN_INTERVAL_MS, options.minIntervalMs)
      .putString(MIN_DISTANCE_M, options.minDistanceM.toString())
      .putString(MAX_ACCURACY_M, options.maxAccuracyM.toString())
      .putLong(HEARTBEAT_MS, options.heartbeatMs)
    if (continuing && existing != null) {
      editor.putLong(STARTED_AT, existing.startedAt)
    } else {
      editor.putLong(STARTED_AT, now).putLong(POINT_COUNT, 0L).remove(LAST_POINT_AT).putInt(RESTART_COUNT, 0)
    }
    editor.apply()
  }

  fun recordPoint(pointCount: Long, t: Long) {
    prefs.edit().putLong(POINT_COUNT, pointCount).putLong(LAST_POINT_AT, t).apply()
  }

  /** The user stopped recording. */
  fun end() {
    prefs.edit().putBoolean(WANTED, false).apply()
  }

  /** The system restarted the service after killing it. */
  fun noteRestart() {
    prefs.edit().putInt(RESTART_COUNT, restartCount() + 1).apply()
  }

  fun restartCount(): Int = prefs.getInt(RESTART_COUNT, 0)

  private companion object {
    const val WANTED = "wanted"
    const val TRIP_ID = "tripId"
    const val TITLE = "title"
    const val TEXT = "text"
    const val MIN_INTERVAL_MS = "minIntervalMs"
    const val MIN_DISTANCE_M = "minDistanceM"
    const val MAX_ACCURACY_M = "maxAccuracyM"
    const val HEARTBEAT_MS = "heartbeatMs"
    const val STARTED_AT = "startedAt"
    const val POINT_COUNT = "pointCount"
    const val LAST_POINT_AT = "lastPointAt"
    const val RESTART_COUNT = "restartCount"
  }
}
