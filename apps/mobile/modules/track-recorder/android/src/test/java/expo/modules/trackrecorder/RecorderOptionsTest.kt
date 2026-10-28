package expo.modules.trackrecorder

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class RecorderOptionsTest {
  private fun create(
    tripId: String = "trip-1",
    interval: Double = 10_000.0,
    distance: Double = 10.0,
    accuracy: Double = 150.0,
    heartbeat: Double = 300_000.0,
  ) = RecorderOptions.create(tripId, "title", "text", interval, distance, accuracy, heartbeat)

  @Test fun keepsValidValues() {
    val o = create()
    assertEquals(RecorderOptions("trip-1", "title", "text", 10_000, 10.0, 150.0, 300_000), o)
  }

  @Test fun clampsOutOfRangeValues() {
    val o = create(interval = 5.0, distance = -3.0, accuracy = 1e9, heartbeat = 1.0)
    assertEquals(1_000L, o.minIntervalMs)
    assertEquals(0.0, o.minDistanceM, 0.0)
    assertEquals(10_000.0, o.maxAccuracyM, 0.0)
    assertEquals(30_000L, o.heartbeatMs)
    assertEquals(3_600_000L, create(interval = 1e12).minIntervalMs)
  }

  @Test fun replacesNonFiniteValuesWithDefaults() {
    val o = create(interval = Double.NaN, distance = Double.POSITIVE_INFINITY, accuracy = Double.NaN, heartbeat = Double.NaN)
    assertEquals(RecorderOptions.DEFAULT_MIN_INTERVAL_MS, o.minIntervalMs)
    assertEquals(RecorderOptions.DEFAULT_MIN_DISTANCE_M, o.minDistanceM, 0.0)
    assertEquals(RecorderOptions.DEFAULT_MAX_ACCURACY_M, o.maxAccuracyM, 0.0)
    assertEquals(RecorderOptions.DEFAULT_HEARTBEAT_MS, o.heartbeatMs)
  }

  @Test fun zeroAccuracyLimitMeansNoLimit() {
    assertEquals(0.0, create(accuracy = 0.0).maxAccuracyM, 0.0)
  }

  @Test fun rejectsTripIdsThatWouldBreakTheBufferFormat() {
    assertThrows(IllegalArgumentException::class.java) { create(tripId = "") }
    assertThrows(IllegalArgumentException::class.java) { create(tripId = "a\tb") }
    assertThrows(IllegalArgumentException::class.java) { create(tripId = "a\nb") }
  }
}
