package expo.modules.trackrecorder

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BatteryLogicTest {
  @Test fun fractionOfTheScale() {
    assertEquals(0.5, BatteryLogic.fraction(50, 100)!!, 1e-9)
    assertEquals(0.0, BatteryLogic.fraction(0, 100)!!, 1e-9)
    assertEquals(1.0, BatteryLogic.fraction(100, 100)!!, 1e-9)
    assertEquals(0.25, BatteryLogic.fraction(1, 4)!!, 1e-9)
  }

  @Test fun unusableExtrasGiveNull() {
    assertNull(BatteryLogic.fraction(-1, 100))
    assertNull(BatteryLogic.fraction(50, -1))
    assertNull(BatteryLogic.fraction(50, 0))
    assertNull(BatteryLogic.fraction(101, 100))
  }

  @Test fun chargingAndFullMeanPluggedIn() {
    assertTrue(BatteryLogic.isCharging(2))
    assertTrue(BatteryLogic.isCharging(5))
    assertFalse(BatteryLogic.isCharging(3)) // discharging
    assertFalse(BatteryLogic.isCharging(4)) // not charging
    assertFalse(BatteryLogic.isCharging(-1))
  }

  @Test fun manufacturerIsALowercaseToken() {
    assertEquals("xiaomi", BatteryLogic.manufacturerKey("Xiaomi"))
    assertEquals("honor", BatteryLogic.manufacturerKey(" HONOR "))
    assertEquals("oneplus", BatteryLogic.manufacturerKey("OnePlus"))
    assertNull(BatteryLogic.manufacturerKey(""))
    assertNull(BatteryLogic.manufacturerKey("unknown"))
    assertNull(BatteryLogic.manufacturerKey(null))
  }
}

class GeoTest {
  @Test fun zeroDistanceForTheSamePoint() {
    assertEquals(0.0, Geo.haversineM(35.0, 139.0, 35.0, 139.0), 1e-9)
  }

  @Test fun oneDegreeOfLatitudeIsAbout111Km() {
    assertEquals(111_195.0, Geo.haversineM(0.0, 0.0, 1.0, 0.0), 50.0)
  }

  @Test fun tokyoToOsakaIsAbout403Km() {
    assertEquals(403_059.0, Geo.haversineM(35.6812, 139.7671, 34.7025, 135.4959), 100.0)
  }

  @Test fun isSymmetric() {
    assertEquals(
      Geo.haversineM(48.8584, 2.2945, -33.8568, 151.2153),
      Geo.haversineM(-33.8568, 151.2153, 48.8584, 2.2945),
      1e-6,
    )
  }
}

class TrackPointTest {
  @Test fun widenKeepsTheDecimalsOfAFloat() {
    assertEquals(12.3, TrackPoint.widen(12.3f), 0.0)
    assertEquals(0.5, TrackPoint.widen(0.5f), 0.0)
  }

  @Test fun jsObjectHasTheContractFields() {
    val js = TrackPoint(7L, 1.5, 2.5, null, 3.0, null).toJs()
    assertEquals(setOf("t", "lat", "lng", "accuracyM", "altitudeM", "speedMps"), js.keys)
    assertEquals(7L, js["t"])
    assertNull(js["accuracyM"])
    assertEquals(3.0, js["altitudeM"])
  }
}
