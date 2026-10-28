package expo.modules.mediaindex

/**
 * The opaque scanCursor for MediaStore: the generation of every volume at the time of the scan.
 * Format `v1;<volume>=<generation>;...`. Volume names are `external_primary` or a short
 * volume id, so they never contain `;` or `=`. JS must treat the string as opaque.
 */
object ScanCursor {
  private const val PREFIX = "v1"

  fun encode(generations: Map<String, Long>): String =
    (listOf(PREFIX) + generations.toSortedMap().map { (volume, gen) -> "$volume=$gen" }).joinToString(";")

  /** Returns null for null, empty or unrecognised input; the caller then does a full scan. */
  fun decode(cursor: String?): Map<String, Long>? {
    if (cursor.isNullOrEmpty()) return null
    val parts = cursor.split(';')
    if (parts.firstOrNull() != PREFIX) return null
    val result = mutableMapOf<String, Long>()
    for (part in parts.drop(1)) {
      val i = part.indexOf('=')
      if (i <= 0) return null
      val gen = part.substring(i + 1).toLongOrNull() ?: return null
      result[part.substring(0, i)] = gen
    }
    return result
  }
}
