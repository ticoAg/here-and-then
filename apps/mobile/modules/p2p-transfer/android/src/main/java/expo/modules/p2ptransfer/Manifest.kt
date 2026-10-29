package expo.modules.p2ptransfer

import java.io.File

/** One photo to offer, as JavaScript hands it over (`P2pSourceItem`). */
data class SourceItem(
  val id: String,
  val uri: String,
  val name: String,
  val mime: String,
  val width: Int?,
  val height: Int?,
  val takenAt: Long?,
  val offsetMin: Int?,
  /** "strip" or "write". */
  val metadata: String,
  val lat: Double?,
  val lng: Double?,
  val heading: Double?,
) {
  companion object {
    /**
     * Reads the items JavaScript passes to `setManifest`. Throws `too_many_items` above the
     * session limit and `invalid_payload` for a duplicate or malformed id, a missing uri or a
     * location that is not a pair.
     */
    fun parseAll(raw: List<Map<String, Any?>>): List<SourceItem> {
      if (raw.size > P2p.MAX_ITEMS) throw P2pError("too_many_items", "At most ${P2p.MAX_ITEMS} photos per session")
      val seen = HashSet<String>()
      return raw.map { map ->
        val id = map["id"] as? String
        if (!P2p.isItemId(id) || !seen.add(id!!)) throw P2pError("invalid_payload", "Duplicate or malformed item id")
        val uri = map["uri"] as? String
        if (uri.isNullOrEmpty()) throw P2pError("invalid_payload", "Item $id has no uri")
        val metadata = map["metadata"] as? String
        if (metadata != "strip" && metadata != "write") throw P2pError("invalid_payload", "Item $id: metadata must be strip or write")
        val lat = JsonFields.double(map, "lat")
        val lng = JsonFields.double(map, "lng")
        val heading = JsonFields.double(map, "heading")
        if ((lat == null) != (lng == null)) throw P2pError("invalid_payload", "Item $id: lat and lng come together")
        if (lat != null && (lat !in -90.0..90.0 || lng!! !in -180.0..180.0)) throw P2pError("invalid_payload", "Item $id: location out of range")
        if (heading != null && (heading < 0.0 || heading >= 360.0)) throw P2pError("invalid_payload", "Item $id: heading out of range")
        SourceItem(
          id = id,
          uri = uri,
          name = (map["name"] as? String).orEmpty(),
          mime = (map["mime"] as? String).orEmpty().lowercase(),
          width = JsonFields.long(map, "width")?.toInt(),
          height = JsonFields.long(map, "height")?.toInt(),
          takenAt = JsonFields.long(map, "takenAt"),
          offsetMin = JsonFields.long(map, "offsetMin")?.toInt(),
          metadata = metadata,
          lat = lat,
          lng = lng,
          heading = heading,
        )
      }
    }
  }
}

/** One photo in the manifest (`P2pManifestItem`); `bytes` and `sha256` are those of the file that is sent. */
data class ManifestItem(
  val id: String,
  val name: String,
  val bytes: Long,
  val mime: String,
  val width: Int,
  val height: Int,
  val takenAt: Long?,
  val offsetMin: Int?,
  val lat: Double?,
  val lng: Double?,
  val heading: Double?,
  val sha256: String,
  val nonce: String,
) {
  fun toJson(): Map<String, Any?> {
    val map = LinkedHashMap<String, Any?>()
    map["id"] = id
    map["name"] = name
    map["bytes"] = bytes
    map["mime"] = mime
    map["width"] = width
    map["height"] = height
    map["takenAt"] = takenAt
    map["offsetMin"] = offsetMin
    if (lat != null && lng != null) {
      map["lat"] = lat
      map["lng"] = lng
    }
    if (heading != null) map["heading"] = heading
    map["sha256"] = sha256
    map["nonce"] = nonce
    return map
  }

  companion object {
    private fun intIn(v: Long?, min: Long, max: Long): Int? = v?.takeIf { it in min..max }?.toInt()

    /** `parseManifestItem`: null when anything is out of range or inconsistent. `metadata` false refuses a location or heading. */
    fun parse(map: Map<String, Any?>, metadata: Boolean): ManifestItem? {
      val id = JsonFields.string(map, "id")
      if (!P2p.isItemId(id)) return null
      val name = JsonFields.string(map, "name")
      if (name == null || name.isEmpty() || name.length > P2p.ITEM_NAME_MAX) return null
      val bytes = JsonFields.long(map, "bytes")
      if (bytes == null || bytes < 0 || bytes > P2p.MAX_ITEM_BYTES) return null
      val mime = JsonFields.string(map, "mime")
      if (mime == null || !P2p.MIME.matches(mime)) return null
      val width = intIn(JsonFields.long(map, "width"), 1, 100_000) ?: return null
      val height = intIn(JsonFields.long(map, "height"), 1, 100_000) ?: return null
      val takenAtRaw = map["takenAt"]
      val takenAt = if (takenAtRaw == null) null else JsonFields.long(map, "takenAt")?.takeIf { it >= 0 } ?: return null
      val offsetRaw = map["offsetMin"]
      val offsetMin = if (offsetRaw == null) null else intIn(JsonFields.long(map, "offsetMin"), -14 * 60L, 14 * 60L) ?: return null
      val sha = JsonFields.string(map, "sha256")
      if (sha == null || !P2p.SHA256_HEX.matches(sha)) return null
      val nonce = JsonFields.string(map, "nonce")
      if (!P2p.isNonce(nonce)) return null

      val hasLat = map.containsKey("lat")
      val hasLng = map.containsKey("lng")
      val hasHeading = map.containsKey("heading")
      if (hasLat != hasLng) return null
      if (!metadata && (hasLat || hasHeading)) return null
      var lat: Double? = null
      var lng: Double? = null
      if (hasLat) {
        lat = JsonFields.double(map, "lat")?.takeIf { it.isFinite() && it in -90.0..90.0 } ?: return null
        lng = JsonFields.double(map, "lng")?.takeIf { it.isFinite() && it in -180.0..180.0 } ?: return null
      }
      var heading: Double? = null
      if (hasHeading) {
        heading = JsonFields.double(map, "heading")?.takeIf { it.isFinite() && it >= 0.0 && it < 360.0 } ?: return null
      }
      return ManifestItem(id!!, name, bytes, mime, width, height, takenAt, offsetMin, lat, lng, heading, sha, nonce!!)
    }
  }
}

/** The answer of `GET /manifest` (`P2pManifestPage`). */
data class ManifestPage(
  val sessionId: String,
  val sender: String,
  val quality: String,
  val metadata: Boolean,
  val total: Int,
  val from: Int,
  val ready: Int,
  val items: List<ManifestItem>,
) {
  fun toJson(): Map<String, Any?> = linkedMapOf(
    "v" to P2p.PROTOCOL_VERSION,
    "sid" to sessionId,
    "sender" to sender,
    "quality" to quality,
    "metadata" to metadata,
    "total" to total,
    "from" to from,
    "ready" to ready,
    "items" to items.map { it.toJson() },
  )

  companion object {
    /** `parseManifestPage`: null when anything in it is out of range or inconsistent. */
    fun parse(map: Map<String, Any?>): ManifestPage? {
      if (JsonFields.long(map, "v") != P2p.PROTOCOL_VERSION.toLong()) return null
      val sid = JsonFields.string(map, "sid")
      if (!P2p.isSessionId(sid)) return null
      val sender = JsonFields.string(map, "sender") ?: return null
      if (sender.length > 4 * P2p.NAME_MAX_CHARS) return null
      val quality = JsonFields.string(map, "quality")
      if (quality != "original" && quality != "long2048") return null
      val metadata = JsonFields.bool(map, "metadata") ?: return null
      val total = JsonFields.long(map, "total")?.takeIf { it in 0..P2p.MAX_ITEMS.toLong() }?.toInt() ?: return null
      val from = JsonFields.long(map, "from")?.takeIf { it in 0..P2p.MAX_ITEMS.toLong() }?.toInt() ?: return null
      val ready = JsonFields.long(map, "ready")?.takeIf { it in 0..total.toLong() }?.toInt() ?: return null
      val raw = JsonFields.list(map, "items") ?: return null
      if (raw.size > P2p.MANIFEST_PAGE_ITEMS || from + raw.size > ready) return null
      val items = ArrayList<ManifestItem>(raw.size)
      for (entry in raw) {
        @Suppress("UNCHECKED_CAST")
        val item = ManifestItem.parse((entry as? Map<String, Any?>) ?: return null, metadata) ?: return null
        items.add(item)
      }
      if (items.map { it.id }.toSet().size != items.size) return null
      return ManifestPage(sid!!, sender, quality, metadata, total, from, ready, items)
    }
  }
}

/** A prepared item: its manifest entry, the bytes to send and the temp file to delete when it is settled. */
class PreparedItem(val manifest: ManifestItem, val source: ByteSource, val tempFile: File?)

/** Turns an offered original into the file that is sent (resizing, EXIF rewrite, hashing). Blocking. */
interface ItemPreparer {
  /** Throws `source_unavailable` when the original cannot be read. */
  fun prepare(item: SourceItem, quality: String, tempDir: File): PreparedItem
}

/** `P2P_ITEM_NAME_MAX`: the display name cut to the manifest limit, never empty. */
fun manifestName(name: String, fallback: String): String {
  val cleaned = P2p.cleanText(name).ifEmpty { fallback }
  if (cleaned.length <= P2p.ITEM_NAME_MAX) return cleaned
  var end = P2p.ITEM_NAME_MAX
  if (Character.isHighSurrogate(cleaned[end - 1])) end--
  return cleaned.substring(0, end)
}
