package expo.modules.trackrecorder

/** What the recorder was started with. The service reads it back from `RecorderStore` after a system restart. */
data class RecorderOptions(
  val tripId: String,
  val notificationTitle: String,
  val notificationText: String,
  val minIntervalMs: Long,
  val minDistanceM: Double,
  val maxAccuracyM: Double,
  val heartbeatMs: Long,
) {
  companion object {
    const val DEFAULT_MIN_INTERVAL_MS = 10_000L
    const val DEFAULT_MIN_DISTANCE_M = 10.0
    const val DEFAULT_MAX_ACCURACY_M = 150.0
    const val DEFAULT_HEARTBEAT_MS = 300_000L

    private const val MIN_INTERVAL_MS = 1_000L
    private const val MAX_INTERVAL_MS = 3_600_000L
    private const val MAX_DISTANCE_M = 5_000.0
    private const val MAX_ACCURACY_M = 10_000.0
    private const val MIN_HEARTBEAT_MS = 30_000L
    private const val MAX_HEARTBEAT_MS = 3_600_000L

    /**
     * Builds the options from what JS passed. Out-of-range or non-finite numbers are clamped, not
     * rejected, so a bad setting never prevents recording. A trip id must be a plain token because
     * it is written to the point buffer, one line per point.
     */
    fun create(
      tripId: String,
      notificationTitle: String,
      notificationText: String,
      minIntervalMs: Double,
      minDistanceM: Double,
      maxAccuracyM: Double,
      heartbeatMs: Double,
    ): RecorderOptions {
      require(tripId.isNotEmpty() && tripId.none { it == '\t' || it == '\n' || it == '\r' }) {
        "Invalid trip id"
      }
      return RecorderOptions(
        tripId = tripId,
        notificationTitle = notificationTitle,
        notificationText = notificationText,
        minIntervalMs = clampLong(minIntervalMs, MIN_INTERVAL_MS, MAX_INTERVAL_MS, DEFAULT_MIN_INTERVAL_MS),
        minDistanceM = clampDouble(minDistanceM, 0.0, MAX_DISTANCE_M, DEFAULT_MIN_DISTANCE_M),
        // 0 turns the accuracy filter off.
        maxAccuracyM = clampDouble(maxAccuracyM, 0.0, MAX_ACCURACY_M, DEFAULT_MAX_ACCURACY_M),
        heartbeatMs = clampLong(heartbeatMs, MIN_HEARTBEAT_MS, MAX_HEARTBEAT_MS, DEFAULT_HEARTBEAT_MS),
      )
    }

    private fun clampLong(value: Double, min: Long, max: Long, fallback: Long): Long =
      if (value.isNaN() || value.isInfinite()) fallback else value.toLong().coerceIn(min, max)

    private fun clampDouble(value: Double, min: Double, max: Double, fallback: Double): Double =
      if (value.isNaN() || value.isInfinite()) fallback else value.coerceIn(min, max)
  }
}
