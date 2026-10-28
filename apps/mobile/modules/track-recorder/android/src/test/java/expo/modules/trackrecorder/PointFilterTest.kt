package expo.modules.trackrecorder

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PointFilterTest {
  private val start = 1_000_000L

  // 10 s, 10 m, 100 m accuracy, 5 min heartbeat.
  private fun filter() = PointFilter(10_000, 10.0, 100.0, 300_000, start)

  // About 11.1 m per 0.0001 degree of latitude.
  private fun point(t: Long, lat: Double = 35.0, accuracy: Double? = 5.0) =
    TrackPoint(t, lat, 139.0, accuracy, null, null)

  @Test fun acceptsTheFirstGoodFix() {
    assertTrue(filter().accept(point(start + 1_000)))
  }

  @Test fun dropsFixesCloserInTimeThanTheInterval() {
    val f = filter()
    assertTrue(f.accept(point(start + 1_000)))
    assertFalse(f.accept(point(start + 6_000, lat = 35.01)))
    assertTrue(f.accept(point(start + 11_000, lat = 35.01)))
  }

  @Test fun dropsFixesThatDidNotMoveEnough() {
    val f = filter()
    assertTrue(f.accept(point(start + 1_000)))
    // 5.5 m north after 20 s: too close.
    assertFalse(f.accept(point(start + 21_000, lat = 35.00005)))
    // 11 m north after 30 s: far enough.
    assertTrue(f.accept(point(start + 31_000, lat = 35.0001)))
  }

  @Test fun measuresMovementFromTheLastAcceptedPointNotTheLastFix() {
    val f = filter()
    assertTrue(f.accept(point(start + 1_000)))
    assertFalse(f.accept(point(start + 21_000, lat = 35.00006)))
    // 12 m from the accepted point although only 6 m from the dropped one.
    assertTrue(f.accept(point(start + 41_000, lat = 35.00012)))
  }

  @Test fun keepsAHeartbeatPointWhileStandingStill() {
    val f = filter()
    assertTrue(f.accept(point(start + 1_000)))
    assertFalse(f.accept(point(start + 200_000)))
    assertTrue(f.accept(point(start + 301_000)))
  }

  @Test fun dropsInaccurateFixes() {
    val f = filter()
    assertFalse(f.accept(point(start + 1_000, accuracy = 500.0)))
    assertTrue(f.accept(point(start + 12_000, accuracy = 80.0)))
    assertFalse(f.accept(point(start + 30_000, lat = 35.01, accuracy = 101.0)))
  }

  @Test fun acceptsAnInaccurateFixWhenNothingElseCameForAWhile() {
    val f = filter()
    assertTrue(f.accept(point(start + 1_000)))
    assertTrue(f.accept(point(start + 400_000, lat = 35.01, accuracy = 900.0)))
  }

  @Test fun anInaccurateFirstFixIsAcceptedOnlyAfterTheHeartbeatSinceStart() {
    val f = filter()
    assertFalse(f.accept(point(start + 100_000, accuracy = 900.0)))
    assertTrue(f.accept(point(start + 300_000, accuracy = 900.0)))
  }

  @Test fun noAccuracyLimitWhenSetToZero() {
    val f = PointFilter(10_000, 10.0, 0.0, 300_000, start)
    assertTrue(f.accept(point(start + 1_000, accuracy = 5_000.0)))
  }

  @Test fun fixesWithoutAccuracyAreAccepted() {
    assertTrue(filter().accept(point(start + 1_000, accuracy = null)))
  }

  @Test fun dropsFixesNotNewerThanTheLastPoint() {
    val f = filter()
    assertTrue(f.accept(point(start + 50_000)))
    assertFalse(f.accept(point(start + 50_000, lat = 35.1)))
    assertFalse(f.accept(point(start + 40_000, lat = 35.1)))
  }

  @Test fun acceptedPointsAreSpacedAtLeastTheInterval() {
    val f = filter()
    val accepted = (0..600).map { point(start + it * 1_000L, lat = 35.0 + it * 0.0001) }.filter { f.accept(it) }
    assertTrue(accepted.size > 10)
    accepted.zipWithNext().forEach { (a, b) -> assertTrue(b.t - a.t >= 10_000) }
    assertEquals(start + 0L, accepted.first().t)
  }
}
