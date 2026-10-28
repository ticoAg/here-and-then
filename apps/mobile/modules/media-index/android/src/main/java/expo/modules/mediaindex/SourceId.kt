package expo.modules.mediaindex

/** The platform-neutral `sourceId` for MediaStore items: `<volume>:<_ID>`. Never a content:// URI. */
object SourceId {
  fun format(volume: String, id: Long): String = "$volume:$id"

  fun parse(sourceId: String): Pair<String, Long>? {
    val i = sourceId.lastIndexOf(':')
    if (i <= 0) return null
    val id = sourceId.substring(i + 1).toLongOrNull() ?: return null
    return sourceId.substring(0, i) to id
  }
}
