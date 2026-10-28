package expo.modules.mediaindex

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PermissionLogicTest {
  private val images = PermissionLogic.READ_MEDIA_IMAGES
  private val selected = PermissionLogic.READ_MEDIA_VISUAL_USER_SELECTED
  private val legacy = PermissionLogic.READ_EXTERNAL_STORAGE

  @Test fun requestsTheRightPermissionsPerApiLevel() {
    assertEquals(listOf(legacy, PermissionLogic.ACCESS_MEDIA_LOCATION), PermissionLogic.permissionsToRequest(30))
    assertEquals(listOf(legacy, PermissionLogic.ACCESS_MEDIA_LOCATION), PermissionLogic.permissionsToRequest(32))
    assertFalse(selected in PermissionLogic.permissionsToRequest(33))
    assertTrue(selected in PermissionLogic.permissionsToRequest(34))
    assertTrue(images in PermissionLogic.permissionsToRequest(36))
  }

  @Test fun notDeterminedBecomesDeniedOnlyAfterARequest() {
    assertEquals("notDetermined", PermissionLogic.state(34, emptySet(), false))
    assertEquals("denied", PermissionLogic.state(34, emptySet(), true))
  }

  @Test fun fullAccess() {
    assertEquals("full", PermissionLogic.state(34, setOf(images, selected), true))
    assertEquals("full", PermissionLogic.state(33, setOf(images), true))
    assertEquals("full", PermissionLogic.state(31, setOf(legacy), true))
  }

  @Test fun android14PartialAccessIsLimited() {
    assertEquals("limited", PermissionLogic.state(34, setOf(selected), true))
  }

  @Test fun visualUserSelectedMeansNothingBeforeAndroid14() {
    assertEquals("denied", PermissionLogic.state(33, setOf(selected), true))
  }

  @Test fun legacyPermissionDoesNotGrantAccessOnAndroid13() {
    assertEquals("denied", PermissionLogic.state(33, setOf(legacy), true))
  }

  @Test fun mediaLocation() {
    assertTrue(PermissionLogic.canReadLocation(setOf(PermissionLogic.ACCESS_MEDIA_LOCATION)))
    assertFalse(PermissionLogic.canReadLocation(setOf(images)))
  }
}
