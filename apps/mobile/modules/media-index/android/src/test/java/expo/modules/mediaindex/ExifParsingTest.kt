package expo.modules.mediaindex

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ExifParsingTest {
  private val utcPlus9 = { _: Long -> 540 }

  @Test fun locationRejectsMissingOutOfRangeAndNullIsland() {
    assertEquals(35.5 to 139.5, ExifParsing.location(35.5, 139.5))
    assertEquals(-33.9 to -70.1, ExifParsing.location(-33.9, -70.1))
    assertNull(ExifParsing.location(null, 139.5))
    assertNull(ExifParsing.location(35.5, null))
    assertNull(ExifParsing.location(91.0, 10.0))
    assertNull(ExifParsing.location(10.0, 181.0))
    assertNull(ExifParsing.location(Double.NaN, 10.0))
    assertNull(ExifParsing.location(0.0, 0.0))
    assertEquals(0.0 to 10.0, ExifParsing.location(0.0, 10.0))
  }

  @Test fun headingNormalisesTo0Inclusive360Exclusive() {
    assertEquals(0.0, ExifParsing.heading(0.0)!!, 0.0)
    assertEquals(0.0, ExifParsing.heading(360.0)!!, 0.0)
    assertEquals(359.99, ExifParsing.heading(359.99)!!, 0.0)
    assertEquals(123.5, ExifParsing.heading(123.5)!!, 0.0)
    assertNull(ExifParsing.heading(-1.0)) // ExifInterface default for a missing tag
    assertNull(ExifParsing.heading(361.0))
    assertNull(ExifParsing.heading(Double.NaN))
    assertNull(ExifParsing.heading(null))
  }

  @Test fun offsetMinutes() {
    assertEquals(540, ExifParsing.offsetMinutes("+09:00"))
    assertEquals(-210, ExifParsing.offsetMinutes("-03:30"))
    assertEquals(0, ExifParsing.offsetMinutes("+00:00"))
    assertEquals(345, ExifParsing.offsetMinutes(" +05:45 "))
    assertNull(ExifParsing.offsetMinutes("0900"))
    assertNull(ExifParsing.offsetMinutes("+15:00"))
    assertNull(ExifParsing.offsetMinutes("+09:60"))
    assertNull(ExifParsing.offsetMinutes(null))
  }

  @Test fun takenAtUsesExifWithOffset() {
    // 2024-05-01 12:00:00 at +09:00 is 03:00:00 UTC.
    val (utc, offset) = ExifParsing.takenAt("2024:05:01 12:00:00", null, "+09:00", 111L, utcPlus9)
    assertEquals(1714532400000L, utc)
    assertEquals(540, offset)
  }

  @Test fun takenAtKeepsSubSeconds() {
    val (utc, _) = ExifParsing.takenAt("2024:05:01 12:00:00", "5", "+09:00", null, utcPlus9)
    assertEquals(1714532400500L, utc) // "5" means .5 s
    val (utc2, _) = ExifParsing.takenAt("2024:05:01 12:00:00", "123456", "+00:00", null, utcPlus9)
    assertEquals(1714564800123L, utc2)
  }

  @Test fun takenAtFallsBackToMediaStoreWithoutOffset() {
    val (utc, offset) = ExifParsing.takenAt("2024:05:01 12:00:00", null, null, 1714000000000L, utcPlus9)
    assertEquals(1714000000000L, utc)
    assertNull(offset)
  }

  @Test fun takenAtGuessesDeviceOffsetOnlyAsLastResort() {
    val (utc, offset) = ExifParsing.takenAt("2024:05:01 12:00:00", null, null, null, utcPlus9)
    assertEquals(1714532400000L, utc)
    assertNull(offset) // a guess is not recorded as a fact
  }

  @Test fun takenAtIsNullWhenNothingIsUsable() {
    assertEquals(null to null, ExifParsing.takenAt(null, null, null, null, utcPlus9))
    assertEquals(null to null, ExifParsing.takenAt("0000:00:00 00:00:00", null, "+09:00", 0L, utcPlus9))
    assertEquals(null to null, ExifParsing.takenAt("garbage", null, null, null, utcPlus9))
  }

  @Test fun orientationFocalLengthTextAndDimension() {
    assertEquals(6, ExifParsing.orientation(6))
    assertNull(ExifParsing.orientation(0))
    assertNull(ExifParsing.orientation(9))
    assertEquals(4.25, ExifParsing.focalLength(4.25)!!, 0.0)
    assertNull(ExifParsing.focalLength(0.0))
    assertNull(ExifParsing.focalLength(Double.NaN))
    assertEquals("Google", ExifParsing.text("  Google\u0000\u0000 "))
    assertNull(ExifParsing.text("   "))
    assertNull(ExifParsing.text(null))
    assertEquals(4000, ExifParsing.dimension(4000))
    assertNull(ExifParsing.dimension(0))
  }
}
