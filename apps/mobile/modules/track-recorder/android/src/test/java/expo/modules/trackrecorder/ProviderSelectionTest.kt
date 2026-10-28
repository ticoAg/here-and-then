package expo.modules.trackrecorder

import org.junit.Assert.assertEquals
import org.junit.Test

class ProviderSelectionTest {
  private val all = setOf("passive", "fused", "gps", "network")

  @Test fun usesTheFusedProviderOnApi31AndNewerWhenTheDeviceHasOne() {
    assertEquals(listOf("fused"), ProviderSelection.plan(31, all, escalated = false))
    assertEquals(listOf("fused"), ProviderSelection.plan(36, all, escalated = false))
  }

  @Test fun fusedDoesNotExistBeforeApi31() {
    assertEquals(listOf("gps"), ProviderSelection.plan(30, all, escalated = false))
  }

  @Test fun fallsBackToGpsWhenThereIsNoFusedProvider() {
    assertEquals(listOf("gps"), ProviderSelection.plan(34, setOf("passive", "gps", "network"), escalated = false))
  }

  @Test fun fallsBackToTheNetworkProviderWithoutGps() {
    assertEquals(listOf("network"), ProviderSelection.plan(34, setOf("passive", "network"), escalated = false))
  }

  @Test fun plansNothingWhenLocationIsOff() {
    assertEquals(emptyList<String>(), ProviderSelection.plan(34, setOf("passive"), escalated = false))
    assertEquals(emptyList<String>(), ProviderSelection.plan(34, emptySet(), escalated = true))
  }

  @Test fun escalationListensToEveryUsableProviderAndNeverPassive() {
    assertEquals(listOf("fused", "gps", "network"), ProviderSelection.plan(34, all, escalated = true))
    assertEquals(listOf("gps", "network"), ProviderSelection.plan(30, all, escalated = true))
    assertEquals(listOf("gps"), ProviderSelection.plan(34, setOf("gps"), escalated = true))
  }
}
