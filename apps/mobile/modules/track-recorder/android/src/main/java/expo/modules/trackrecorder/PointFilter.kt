package expo.modules.trackrecorder

/**
 * Decides which fixes become track points. The location providers are asked for every fix (no
 * distance filter), so this is where the track is thinned:
 *  - a point needs at least `minIntervalMs` since the previous one and `minDistanceM` of movement;
 *  - while standing still one point is still kept every `heartbeatMs`, so a quiet track is not
 *    mistaken for a dead service;
 *  - fixes less accurate than `maxAccuracyM` are dropped (network fixes indoors can be off by
 *    kilometres), unless nothing was accepted for `heartbeatMs`: a poor point beats none;
 *  - fixes that are not newer than the last accepted one are dropped.
 * `startedAt` is the time the recording began; it stands in for the previous point before the first.
 */
class PointFilter(
  private val minIntervalMs: Long,
  private val minDistanceM: Double,
  private val maxAccuracyM: Double,
  private val heartbeatMs: Long,
  private val startedAt: Long,
) {
  private var last: TrackPoint? = null

  fun accept(point: TrackPoint): Boolean {
    val previous = last
    if (previous != null && point.t <= previous.t) return false
    val sinceMs = point.t - (previous?.t ?: startedAt)

    val accuracy = point.accuracyM
    val poor = maxAccuracyM > 0 && accuracy != null && accuracy > maxAccuracyM
    if (poor && sinceMs < heartbeatMs) return false

    if (previous != null) {
      if (sinceMs < minIntervalMs) return false
      val movedM = Geo.haversineM(previous.lat, previous.lng, point.lat, point.lng)
      if (movedM < minDistanceM && sinceMs < heartbeatMs) return false
    }
    last = point
    return true
  }
}
