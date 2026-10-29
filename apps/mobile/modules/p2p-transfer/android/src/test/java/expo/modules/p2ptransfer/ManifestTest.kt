package expo.modules.p2ptransfer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class ManifestTest {
  private val item = ManifestItem(
    id = "p1",
    name = "IMG_0001.jpg",
    bytes = 123_456,
    mime = "image/jpeg",
    width = 4000,
    height = 3000,
    takenAt = 1_760_000_000_000,
    offsetMin = 540,
    lat = 35.6586,
    lng = 139.7454,
    heading = 123.5,
    sha256 = "a".repeat(64),
    nonce = "AAMGCQwPEhUYGx4h",
  )

  private fun page(items: List<ManifestItem> = listOf(item, item.copy(id = "p2")), metadata: Boolean = true, total: Int = 3, from: Int = 0, ready: Int = 2) =
    ManifestPage(Vectors.SID, "Ada", "long2048", metadata, total, from, ready, items)

  private fun reparse(json: Map<String, Any?>): ManifestPage? = ManifestPage.parse(Json.parse(Json.write(json)) as Map<String, Any?>)

  @Test fun aPageSurvivesJson() {
    assertEquals(page(), reparse(page().toJson()))
  }

  @Test fun anItemWithoutMetadataHasNoLocationKeys() {
    val bare = item.copy(lat = null, lng = null, heading = null, takenAt = null, offsetMin = null)
    val json = bare.toJson()
    assertEquals(false, json.containsKey("lat"))
    assertEquals(false, json.containsKey("heading"))
    assertEquals(bare, ManifestItem.parse(Json.parse(Json.write(json)) as Map<String, Any?>, false))
  }

  @Test fun aHeadingWithoutAPositionIsPossible() {
    val headingOnly = item.copy(lat = null, lng = null, heading = 10.0)
    assertEquals(10.0, ManifestItem.parse(headingOnly.toJson(), true)!!.heading!!, 0.0)
  }

  @Test fun keepsALocationOutOfAPageThatSaysMetadataIsOff() {
    assertNull(reparse(page(metadata = false).toJson()))
    val bare = item.copy(lat = null, lng = null, heading = null)
    assertNotNull(reparse(page(listOf(bare), metadata = false, total = 1, ready = 1).toJson()))
  }

  @Test fun rejectsItemsOutOfRange() {
    fun bad(patch: ManifestItem.() -> ManifestItem) = ManifestItem.parse(item.patch().toJson(), true)
    assertNotNull(bad { this })
    assertNull(bad { copy(id = "../etc") })
    assertNull(bad { copy(id = "") })
    assertNull(bad { copy(id = "a".repeat(65)) })
    assertNull(bad { copy(name = "") })
    assertNull(bad { copy(name = "x".repeat(129)) })
    assertNotNull(bad { copy(name = "x".repeat(128)) })
    assertNull(bad { copy(bytes = -1) })
    assertNull(bad { copy(bytes = 201L * 1024 * 1024) })
    assertNull(bad { copy(mime = "text/html") })
    assertNull(bad { copy(width = 0) })
    assertNull(bad { copy(height = 100_001) })
    assertNull(bad { copy(takenAt = -1) })
    assertNull(bad { copy(offsetMin = 15 * 60) })
    assertNull(bad { copy(sha256 = "A".repeat(64)) })
    assertNull(bad { copy(sha256 = "a".repeat(63)) })
    assertNull(bad { copy(nonce = "short") })
    assertNull(bad { copy(lat = 91.0) })
    assertNull(bad { copy(lng = 181.0) })
    assertNull(bad { copy(heading = 360.0) })
    assertNull(bad { copy(heading = -1.0) })
    // A latitude without a longitude.
    assertNull(ManifestItem.parse(item.toJson().filterKeys { it != "lng" }, true))
  }

  @Test fun rejectsPagesThatAreInconsistent() {
    assertNull(reparse(page(from = 1).toJson())) // from + items runs past ready
    assertNull(reparse(page(ready = 4).toJson())) // ready past total
    assertNull(reparse(page(items = listOf(item, item), ready = 2).toJson())) // duplicate id
    assertNull(reparse(page().toJson() + ("quality" to "huge")))
    assertNull(reparse(page().toJson() + ("v" to 2)))
    assertNull(reparse(page().toJson() + ("sid" to "short")))
    assertNull(reparse(page().toJson() + ("total" to 2001)))
    val fiftyOne = (0..50).map { item.copy(id = "p$it") }
    assertNull(reparse(page(fiftyOne, total = 51, ready = 51).toJson()))
  }

  @Test fun sourceItemsAreCheckedAtTheDoor() {
    fun map(id: String, extra: Map<String, Any?> = emptyMap()): Map<String, Any?> =
      mapOf("id" to id, "uri" to "content://media/$id", "name" to "a.jpg", "mime" to "image/jpeg", "width" to 10.0, "height" to 5, "takenAt" to null, "offsetMin" to null, "metadata" to "strip", "lat" to null, "lng" to null, "heading" to null) + extra

    val parsed = SourceItem.parseAll(listOf(map("a"), map("b", mapOf("metadata" to "write", "lat" to 1.5, "lng" to 2.5, "heading" to 90.0))))
    assertEquals(2, parsed.size)
    assertEquals(10, parsed[0].width)
    assertEquals(5, parsed[0].height)
    assertEquals(1.5, parsed[1].lat!!, 0.0)

    fun code(items: List<Map<String, Any?>>) = assertThrows(P2pError::class.java) { SourceItem.parseAll(items) }.code
    assertEquals("invalid_payload", code(listOf(map("a"), map("a")))) // duplicate id
    assertEquals("invalid_payload", code(listOf(map("../a"))))
    assertEquals("invalid_payload", code(listOf(map("a", mapOf("uri" to "")))))
    assertEquals("invalid_payload", code(listOf(map("a", mapOf("metadata" to "keep")))))
    assertEquals("invalid_payload", code(listOf(map("a", mapOf("lat" to 1.0)))))
    assertEquals("invalid_payload", code(listOf(map("a", mapOf("lat" to 99.0, "lng" to 1.0)))))
    assertEquals("invalid_payload", code(listOf(map("a", mapOf("heading" to 360.0)))))
    assertEquals("too_many_items", code((0..2000).map { map("p$it") }))
  }

  @Test fun namesAreCutAtTheManifestLimit() {
    assertEquals("a.jpg", manifestName("a.jpg", "p1"))
    assertEquals("p1", manifestName("   ", "p1"))
    assertEquals(128, manifestName("x".repeat(300), "p1").length)
    // Never half a surrogate pair.
    val cut = manifestName("x".repeat(127) + "😀😀", "p1")
    assertEquals(127, cut.length)
  }
}
