package expo.modules.trackrecorder

/** One recorded fix. WGS-84 degrees; `t` is the UTC time of the fix in milliseconds. */
data class TrackPoint(
  val t: Long,
  val lat: Double,
  val lng: Double,
  val accuracyM: Double?,
  val altitudeM: Double?,
  val speedMps: Double?,
) {
  /** The `TrackPoint` object of the JS contract. */
  fun toJs(): Map<String, Any?> = mapOf(
    "t" to t,
    "lat" to lat,
    "lng" to lng,
    "accuracyM" to accuracyM,
    "altitudeM" to altitudeM,
    "speedMps" to speedMps,
  )

  companion object {
    /**
     * Widens a Float reported by `Location` without the binary noise: 12.3f becomes 12.3, not
     * 12.300000190734863.
     */
    fun widen(value: Float): Double = value.toString().toDouble()
  }
}
