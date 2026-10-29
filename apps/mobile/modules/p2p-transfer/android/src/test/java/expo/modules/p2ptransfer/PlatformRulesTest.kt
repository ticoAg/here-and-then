package expo.modules.p2ptransfer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PlatformRulesTest {
  // ---- images ----

  @Test fun resizesOnlyWhatIsLongerThan2048AndOnlyWhenAsked() {
    assertTrue(ImageRules.needsResize("long2048", 4000, 3000))
    assertTrue(ImageRules.needsResize("long2048", 3000, 4000))
    assertFalse(ImageRules.needsResize("long2048", 2048, 1536)) // never enlarged, nor re-encoded for nothing
    assertFalse(ImageRules.needsResize("long2048", 1000, 800))
    assertFalse(ImageRules.needsResize("original", 8000, 6000))
  }

  @Test fun samplesDownToBetween2048And4095() {
    assertEquals(1, ImageRules.sampleSize(2049, 1000))
    assertEquals(1, ImageRules.sampleSize(4000, 3000))
    assertEquals(2, ImageRules.sampleSize(4096, 3072))
    assertEquals(2, ImageRules.sampleSize(8000, 6000)) // 8000 / 4 = 2000 < 2048: stops at 2
    assertEquals(8, ImageRules.sampleSize(16_384, 12_288))
    for ((w, h) in listOf(4000 to 3000, 8000 to 6000, 12_000 to 9000, 3000 to 6000, 9000 to 2049)) {
      val sample = ImageRules.sampleSize(w, h)
      val decodedLong = maxOf(w, h) / sample
      assertTrue("$w x $h at 1/$sample", decodedLong >= 2048)
      assertTrue("$w x $h at 1/$sample", decodedLong < 4096 || sample == 1)
    }
  }

  @Test fun scalesTheDecodedImageToTheLongEdge() {
    assertEquals(0.5f, ImageRules.scaleFor(4096, 3072), 0.0001f)
    assertEquals(1f, ImageRules.scaleFor(2048, 1000), 0f)
    assertEquals(1f, ImageRules.scaleFor(1000, 500), 0f)
    assertEquals(2048f / 3000f, ImageRules.scaleFor(2000, 3000), 0.0001f)
  }

  @Test fun orientationsFiveToEightSwapTheAxes() {
    for (o in 1..4) assertEquals(4000 to 3000, ImageRules.displayedSize(4000, 3000, o))
    for (o in 5..8) assertEquals(3000 to 4000, ImageRules.displayedSize(4000, 3000, o))
    assertEquals(4000 to 3000, ImageRules.displayedSize(4000, 3000, 0)) // undefined
  }

  @Test fun writesTheHeadingAsAnExifRational() {
    assertEquals("12350/100", ImageRules.headingRational(123.5))
    assertEquals("0/100", ImageRules.headingRational(0.0))
    assertEquals("35999/100", ImageRules.headingRational(359.99))
  }

  @Test fun stripNeedsARewriteExactlyWhenTheFileCarriesAPosition() {
    fun strip(gps: Boolean, xmp: Boolean = false) = ImageRules.exifNeedsChange("strip", gps, xmp, null, null, null, null, null, null)
    assertFalse(strip(false))
    assertTrue(strip(true))
    assertTrue(strip(false, xmp = true))
  }

  @Test fun writeNeedsARewriteWhenTheFileDisagreesWithTheEffectiveValues() {
    fun write(gps: Boolean, curLat: Double?, curLng: Double?, curHeading: Double?, lat: Double?, lng: Double?, heading: Double?, xmp: Boolean = false) =
      ImageRules.exifNeedsChange("write", gps, xmp, curLat, curLng, curHeading, lat, lng, heading)

    // The file already says what the index says: send the original.
    assertFalse(write(true, 35.5, 139.5, 90.0, 35.5, 139.5, 90.0))
    assertFalse(write(true, 35.5000001, 139.5, null, 35.5, 139.5, null))
    // The user corrected the position, or the file has none: write it.
    assertTrue(write(true, 35.5, 139.5, null, 35.6, 139.5, null))
    assertTrue(write(false, null, null, null, 35.6, 139.5, null))
    // A heading that differs or appears.
    assertTrue(write(true, 35.5, 139.5, 80.0, 35.5, 139.5, 90.0))
    assertTrue(write(true, 35.5, 139.5, null, 35.5, 139.5, 90.0))
    // Nothing to write and nothing in the file: untouched. Something in the file: removed.
    assertFalse(write(false, null, null, null, null, null, null))
    assertTrue(write(true, 35.5, 139.5, null, null, null, null))
    // A position the effective values do not have, or a heading that should go.
    assertTrue(write(true, 35.5, 139.5, 90.0, null, null, 90.0))
    assertTrue(write(true, 35.5, 139.5, 90.0, 35.5, 139.5, null))
    assertTrue(write(true, 35.5, 139.5, 90.0, 35.5, 139.5, 90.0, xmp = true))
  }

  @Test fun everyGpsTagIsOnTheStripList() {
    for (tag in listOf("GPSLatitude", "GPSLongitude", "GPSAltitude", "GPSImgDirection", "GPSImgDirectionRef", "GPSTimeStamp", "GPSDateStamp", "GPSProcessingMethod", "GPSDestLatitude", "GPSSpeed", "GPSTrack")) {
      assertTrue(tag, tag in ImageRules.GPS_TAGS)
    }
    assertEquals(ImageRules.GPS_TAGS.size, ImageRules.GPS_TAGS.toSet().size)
  }

  // ---- network ----

  private fun c(name: String, address: String) = NetworkRules.Candidate(name, address)

  @Test fun picksTheHotspotAddressOnAnApInterface() {
    assertEquals("192.168.43.1", NetworkRules.pickHotspotHost(listOf(c("wlan0", "192.168.1.20"), c("wlan1", "192.168.43.1")), "wlan0"))
    assertEquals("192.168.49.1", NetworkRules.pickHotspotHost(listOf(c("rmnet_data0", "10.123.4.5"), c("ap0", "192.168.49.1")), null))
    assertEquals("10.44.0.1", NetworkRules.pickHotspotHost(listOf(c("swlan0", "10.44.0.1"), c("wlan0", "192.168.1.20")), "wlan0"))
    // Single-radio phones put the hotspot on wlan0 when no Wi-Fi is joined.
    assertEquals("192.168.43.1", NetworkRules.pickHotspotHost(listOf(c("wlan0", "192.168.43.1")), null))
  }

  @Test fun neverPicksCellularVpnOrPublicAddresses() {
    assertNull(NetworkRules.pickHotspotHost(listOf(c("rmnet_data1", "10.1.1.1"), c("tun0", "10.8.0.2"), c("ccmni0", "10.2.2.2")), null))
    assertNull(NetworkRules.pickHotspotHost(listOf(c("wlan1", "8.8.8.8")), null))
    assertNull(NetworkRules.pickHotspotHost(listOf(c("wlan0", "192.168.1.20")), "wlan0")) // the client interface
    assertNull(NetworkRules.pickHotspotHost(emptyList(), null))
  }

  @Test fun prefersTheGatewayStyleHostAmongEquals() {
    assertEquals("192.168.43.1", NetworkRules.pickHotspotHost(listOf(c("wlan1", "192.168.43.77"), c("wlan2", "192.168.43.1")), null))
  }

  @Test fun mapsHotspotFailures() {
    for (reason in 1..4) assertEquals("hotspot_failed", NetworkRules.hotspotFailure(reason).code)
    assertTrue(NetworkRules.hotspotFailure(3).message!!.contains("ERROR_INCOMPATIBLE_MODE"))
    assertTrue(NetworkRules.hotspotFailure(4).message!!.contains("ERROR_TETHERING_DISALLOWED"))
    assertTrue(NetworkRules.hotspotFailure(1).message!!.contains("ERROR_NO_CHANNEL"))
    assertTrue(NetworkRules.hotspotFailure(2).message!!.contains("ERROR_GENERIC"))
  }

  @Test fun anAnswerLongBeforeTheTimeoutIsADeclinedDialog() {
    assertEquals("wifi_join_denied", NetworkRules.wifiJoinFailure(2_000, P2p.WIFI_JOIN_TIMEOUT_MS).code)
    assertEquals("wifi_join_failed", NetworkRules.wifiJoinFailure(P2p.WIFI_JOIN_TIMEOUT_MS - 500, P2p.WIFI_JOIN_TIMEOUT_MS).code)
    assertEquals("wifi_join_failed", NetworkRules.wifiJoinFailure(P2p.WIFI_JOIN_TIMEOUT_MS, P2p.WIFI_JOIN_TIMEOUT_MS).code)
  }

  @Test fun theRightPermissionPerApiLevel() {
    assertEquals(NetworkRules.NEARBY_WIFI_DEVICES, NetworkRules.requiredPermission(33))
    assertEquals(NetworkRules.NEARBY_WIFI_DEVICES, NetworkRules.requiredPermission(36))
    assertEquals(NetworkRules.ACCESS_FINE_LOCATION, NetworkRules.requiredPermission(32))
    assertEquals(NetworkRules.ACCESS_FINE_LOCATION, NetworkRules.requiredPermission(30))
    assertEquals("nearbyWifiDevices", NetworkRules.permissionName(NetworkRules.NEARBY_WIFI_DEVICES))
    assertEquals("fineLocation", NetworkRules.permissionName(NetworkRules.ACCESS_FINE_LOCATION))
    assertEquals("coarseLocation", NetworkRules.permissionName(NetworkRules.ACCESS_COARSE_LOCATION))
  }

  @Test fun theHotspotPathAsksForCoarseLocationTogetherWithFineBeforeAndroid13() {
    for (api in listOf(30, 31, 32)) {
      assertEquals(listOf(NetworkRules.ACCESS_FINE_LOCATION, NetworkRules.ACCESS_COARSE_LOCATION), NetworkRules.permissionsToAsk(api, "hotspot"))
      // Coarse alone does not start a hotspot, so it is asked for but not required.
      assertEquals(listOf(NetworkRules.ACCESS_FINE_LOCATION), NetworkRules.permissionsRequired(api, "hotspot"))
    }
    for (api in listOf(33, 34, 36)) {
      assertEquals(listOf(NetworkRules.NEARBY_WIFI_DEVICES), NetworkRules.permissionsToAsk(api, "hotspot"))
      assertEquals(listOf(NetworkRules.NEARBY_WIFI_DEVICES), NetworkRules.permissionsRequired(api, "hotspot"))
    }
  }

  @Test fun theLanPathNeedsNoPermissionAtAll() {
    for (api in listOf(30, 32, 33, 36)) {
      assertEquals(emptyList<String>(), NetworkRules.permissionsToAsk(api, "lan"))
      assertEquals(emptyList<String>(), NetworkRules.permissionsRequired(api, "lan"))
    }
  }

  @Test fun theManifestDeclaresBothLocationPermissionsUpToAndroid12() {
    val manifest = java.io.File("src/main/AndroidManifest.xml").readText()
    for (permission in listOf("ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION")) {
      assertTrue(permission, Regex("android.permission.$permission\"\\s+android:maxSdkVersion=\"32\"").containsMatchIn(manifest))
    }
  }

  // ---- what may be copied into the photo library ----

  private fun header(vararg values: Int) = ByteArray(32).also { values.forEachIndexed { i, v -> it[i] = v.toByte() } }

  @Test fun onlyTheRealThingPassesAsAnImage() {
    assertTrue(ImageRules.headerMatchesMime(header(0xFF, 0xD8, 0xFF, 0xE0), "image/jpeg"))
    assertTrue(ImageRules.headerMatchesMime(header(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A), "image/png"))
    assertTrue(ImageRules.headerMatchesMime("GIF89a".toByteArray(), "image/gif"))
    assertTrue(ImageRules.headerMatchesMime("BM6".toByteArray(), "image/bmp"))
    assertTrue(ImageRules.headerMatchesMime("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ".toByteArray(Charsets.ISO_8859_1), "image/webp"))
    assertTrue(ImageRules.headerMatchesMime("\u0000\u0000\u0000\u0018ftypheic\u0000\u0000\u0000\u0000".toByteArray(Charsets.ISO_8859_1), "image/heic"))
    assertTrue(ImageRules.headerMatchesMime("\u0000\u0000\u0000\u0018ftypavif\u0000\u0000\u0000\u0000".toByteArray(Charsets.ISO_8859_1), "image/avif"))
    // A SQLite database, a text file, or a PNG named as a JPEG are not images of that type.
    assertFalse(ImageRules.headerMatchesMime("SQLite format 3\u0000".toByteArray(Charsets.ISO_8859_1), "image/jpeg"))
    assertFalse(ImageRules.headerMatchesMime("hello".toByteArray(), "image/png"))
    assertFalse(ImageRules.headerMatchesMime(header(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A), "image/jpeg"))
    assertFalse(ImageRules.headerMatchesMime("\u0000\u0000\u0000\u0018ftypmp42\u0000\u0000\u0000\u0000".toByteArray(Charsets.ISO_8859_1), "image/heic"))
    assertFalse(ImageRules.headerMatchesMime(ByteArray(0), "image/jpeg"))
    assertFalse(ImageRules.headerMatchesMime(header(0xFF, 0xD8, 0xFF), "image/x-unknown"))
  }

  // ---- library ----

  @Test fun namesLibraryFilesSafelyWithTheRightExtension() {
    assertEquals("IMG_0001.jpg", LibraryNames.displayName("IMG_0001.jpg", "image/jpeg"))
    assertEquals("IMG_0001.JPEG", LibraryNames.displayName("IMG_0001.JPEG", "image/jpeg"))
    assertEquals("IMG_0001.jpg", LibraryNames.displayName("IMG_0001", "image/jpeg"))
    assertEquals("a_b_c.png", LibraryNames.displayName("a/b\\c", "image/png"))
    assertEquals("photo.webp", LibraryNames.displayName("  ..  ", "image/webp"))
    assertEquals("x.img", LibraryNames.displayName("x.img", "image/x-unknown"))
    assertEquals(100 + 4, LibraryNames.displayName("n".repeat(300), "image/jpeg").length)
    assertEquals("a_b.jpg", LibraryNames.displayName("a:b", "image/jpeg"))
  }
}
