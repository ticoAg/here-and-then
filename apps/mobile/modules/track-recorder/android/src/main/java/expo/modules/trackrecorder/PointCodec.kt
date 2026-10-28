package expo.modules.trackrecorder

/**
 * One buffered point per line: `tripId TAB t TAB lat TAB lng TAB accuracy TAB altitude TAB speed`,
 * an empty field for null. Plain text because it must survive the app dying mid-write and needs
 * no JSON parser (org.json is not available in JVM unit tests).
 */
object PointCodec {
  private const val FIELDS = 7

  fun encode(tripId: String, point: TrackPoint): String = buildString {
    append(tripId).append('\t')
    append(point.t.toString()).append('\t')
    append(point.lat.toString()).append('\t')
    append(point.lng.toString()).append('\t')
    append(point.accuracyM?.toString() ?: "").append('\t')
    append(point.altitudeM?.toString() ?: "").append('\t')
    append(point.speedMps?.toString() ?: "")
    append('\n')
  }

  /** The trip id and point of a line (without its line break), or null when the line is malformed. */
  fun decode(line: String): Pair<String, TrackPoint>? {
    val f = line.split('\t')
    if (f.size != FIELDS || f[0].isEmpty()) return null
    val t = f[1].toLongOrNull() ?: return null
    val lat = f[2].toDoubleOrNull() ?: return null
    val lng = f[3].toDoubleOrNull() ?: return null
    if (!lat.isFinite() || !lng.isFinite() || lat !in -90.0..90.0 || lng !in -180.0..180.0) return null
    // An empty field is null; a present but unparsable one means the line is damaged.
    if (!validOptional(f[4]) || !validOptional(f[5]) || !validOptional(f[6])) return null
    return f[0] to TrackPoint(t, lat, lng, f[4].toDoubleOrNull(), f[5].toDoubleOrNull(), f[6].toDoubleOrNull())
  }

  private fun validOptional(field: String): Boolean =
    field.isEmpty() || field.toDoubleOrNull()?.isFinite() == true
}
