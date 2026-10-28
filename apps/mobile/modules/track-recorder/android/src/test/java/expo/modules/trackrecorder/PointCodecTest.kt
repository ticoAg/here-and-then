package expo.modules.trackrecorder

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PointCodecTest {
  private val full = TrackPoint(1_760_000_000_123L, 35.658581, 139.745433, 12.3, 40.5, 1.25)

  @Test fun roundTripsAFullPoint() {
    val line = PointCodec.encode("trip-1", full).removeSuffix("\n")
    assertEquals("trip-1" to full, PointCodec.decode(line))
  }

  @Test fun roundTripsNullFields() {
    val sparse = TrackPoint(5L, -33.8688, 151.2093, null, null, null)
    val line = PointCodec.encode("t", sparse).removeSuffix("\n")
    assertEquals("t" to sparse, PointCodec.decode(line))
  }

  @Test fun encodesOneLine() {
    val encoded = PointCodec.encode("trip-1", full)
    assertEquals(1, encoded.count { it == '\n' })
    assertEquals('\n', encoded.last())
  }

  @Test fun roundTripsExtremeNumbers() {
    val p = TrackPoint(1L, 0.000001, -179.9999999, 1.0E-5, -10.0, 0.0)
    assertEquals("x" to p, PointCodec.decode(PointCodec.encode("x", p).removeSuffix("\n")))
  }

  @Test fun rejectsMalformedLines() {
    assertNull(PointCodec.decode(""))
    assertNull(PointCodec.decode("trip\t1\t2\t3\t\t"))
    assertNull(PointCodec.decode("trip\tx\t2\t3\t\t\t"))
    assertNull(PointCodec.decode("trip\t1\tNaN\t3\t\t\t"))
    assertNull(PointCodec.decode("trip\t1\t2\t3\toops\t\t"))
    assertNull(PointCodec.decode("trip\t1\t91\t3\t\t\t"))
    assertNull(PointCodec.decode("trip\t1\t2\t181\t\t\t"))
    assertNull(PointCodec.decode("\t1\t2\t3\t\t\t"))
    assertNull(PointCodec.decode("trip\t1\t2\t3\t\t\t\textra"))
  }
}
