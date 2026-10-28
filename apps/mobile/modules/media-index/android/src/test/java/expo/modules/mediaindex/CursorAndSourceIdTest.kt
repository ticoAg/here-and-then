package expo.modules.mediaindex

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CursorAndSourceIdTest {
  @Test fun cursorRoundTripsAndSortsVolumes() {
    val encoded = ScanCursor.encode(mapOf("external_primary" to 1234L, "0000-ABCD" to 99L))
    assertEquals("v1;0000-ABCD=99;external_primary=1234", encoded)
    assertEquals(mapOf("external_primary" to 1234L, "0000-ABCD" to 99L), ScanCursor.decode(encoded))
  }

  @Test fun emptyGenerationMapRoundTrips() {
    assertEquals(emptyMap<String, Long>(), ScanCursor.decode(ScanCursor.encode(emptyMap())))
  }

  @Test fun unrecognisedCursorsMeanFullScan() {
    assertNull(ScanCursor.decode(null))
    assertNull(ScanCursor.decode(""))
    assertNull(ScanCursor.decode("v2;external_primary=1"))
    assertNull(ScanCursor.decode("v1;external_primary"))
    assertNull(ScanCursor.decode("v1;external_primary=abc"))
    assertNull(ScanCursor.decode("v1;=5"))
  }

  @Test fun sourceIdFormatsAndParses() {
    assertEquals("external_primary:42", SourceId.format("external_primary", 42))
    assertEquals("external_primary" to 42L, SourceId.parse("external_primary:42"))
    assertEquals("0000-ABCD" to 7L, SourceId.parse("0000-ABCD:7"))
    assertNull(SourceId.parse("42"))
    assertNull(SourceId.parse("external_primary:x"))
    assertNull(SourceId.parse(":42"))
  }
}
