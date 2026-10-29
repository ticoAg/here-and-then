package expo.modules.p2ptransfer

import java.security.SecureRandom
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProtocolRulesTest {
  private val hotspot = P2p.QrPayload(Vectors.SID, Vectors.KEY, "hotspot", "192.168.43.1", 8421, "AndroidShare_1234", "abcd1234wxyz")
  private val lan = P2p.QrPayload(Vectors.SID, Vectors.KEY, "lan", "10.0.0.7", 40000)

  @Test fun encodesTheQrLikeTheReference() {
    assertEquals(
      "hereandthen://share/join?v=1&s=AAECAwQFBgcICQoLDA0ODw&k=__79_Pv6-fj39vX08_Lx8O_u7ezr6uno5-bl5OPi4eA&m=h&h=192.168.43.1&p=8421&i=AndroidShare_1234&w=abcd1234wxyz",
      P2p.encodeQrPayload(hotspot),
    )
    val text = P2p.encodeQrPayload(lan)
    assertEquals(
      "hereandthen://share/join?v=1&s=AAECAwQFBgcICQoLDA0ODw&k=__79_Pv6-fj39vX08_Lx8O_u7ezr6uno5-bl5OPi4eA&m=l&h=10.0.0.7&p=40000",
      text,
    )
    assertFalse(text.contains("&i="))
    assertTrue(P2p.encodeQrPayload(hotspot).length < 200)
  }

  @Test fun roundTripsPayloadsThatNeedEscaping() {
    for (payload in listOf(hotspot, lan, hotspot.copy(ssid = "我的 热点&=?", passphrase = "p@ss w/rd%20+&="))) {
      assertEquals(P2p.QrDecode.Ok(payload), P2p.decodeQrPayload(P2p.encodeQrPayload(payload)))
    }
    assertTrue(P2p.decodeQrPayload("  ${P2p.encodeQrPayload(lan)}\n") is P2p.QrDecode.Ok)
  }

  @Test fun tellsOtherTextNewerVersionsAndDamageApart() {
    val good = P2p.encodeQrPayload(hotspot)
    assertEquals(P2p.QrDecode.Failed("not_p2p"), P2p.decodeQrPayload("https://example.com/?v=1"))
    assertEquals(P2p.QrDecode.Failed("not_p2p"), P2p.decodeQrPayload(""))
    assertEquals(P2p.QrDecode.Failed("unsupported_version"), P2p.decodeQrPayload(good.replace("v=1", "v=2")))
    val malformed = listOf(
      good.replace("&m=h", "&m=x"),
      good.replace(Regex("&k=[^&]+"), "&k=short"),
      good.replace(Regex("&s=[^&]+"), ""),
      good.replace("&p=8421", "&p=0"),
      good.replace("&p=8421", "&p=70000"),
      good.replace("&h=192.168.43.1", "&h=8.8.8.8"), // never a public host
      good.replace("&h=192.168.43.1", "&h=192.168.43.999"),
      good.replace(Regex("&w=[^&]+"), ""), // a hotspot needs its passphrase
      good.replace(Regex("&w=[^&]+"), "&w=short"),
      "$good&p=1", // duplicate parameter
      "$good&novalue",
      good.replace("&i=AndroidShare_1234", "&i=%E0%A4%A"), // broken escape
      P2p.encodeQrPayload(lan) + "&i=x&w=abcdefgh", // a LAN session has no hotspot
    )
    for (text in malformed) assertEquals(text, P2p.QrDecode.Failed("malformed"), P2p.decodeQrPayload(text))
  }

  @Test fun refusesToEncodeAnInvalidPayload() {
    var failed = 0
    for (bad in listOf(lan.copy(host = "8.8.8.8"), hotspot.copy(ssid = null), hotspot.copy(passphrase = "short"))) {
      try {
        P2p.encodeQrPayload(bad)
      } catch (_: IllegalArgumentException) {
        failed++
      }
    }
    assertEquals(3, failed)
  }

  @Test fun onlyPrivateIPv4Hosts() {
    for (ok in listOf("10.1.2.3", "172.16.0.1", "172.31.255.254", "192.168.0.1", "169.254.1.1")) assertTrue(ok, P2p.isPrivateIPv4(ok))
    for (bad in listOf("172.32.0.1", "172.15.0.1", "8.8.8.8", "127.0.0.1", "10.0.0", "localhost", "10.0.0.256", "010.0.0.1", "10.00.0.1", "192.168.001.1", "192.168.0.01", "172.016.0.1", "10.0.0.1 ")) {
      assertFalse(bad, P2p.isPrivateIPv4(bad))
    }
  }

  @Test fun uriComponentsMatchJavaScript() {
    assertEquals("a%20b%26c%3D%3F%25%2B~!*'()-_.", P2p.encodeUriComponent("a b&c=?%+~!*'()-_."))
    assertEquals("热", P2p.decodeUriComponent("%E7%83%AD"))
    assertEquals("a+b", P2p.decodeUriComponent("a+b"))
    assertNull(P2p.decodeUriComponent("%E7%83")) // truncated UTF-8
    assertNull(P2p.decodeUriComponent("%zz"))
    assertNull(P2p.decodeUriComponent("100%"))
  }

  @Test fun generatesEightDigitsWithoutModuloBias() {
    // 250..255 are skipped: a source of 255s then small values still terminates and never yields a biased digit.
    val seq = intArrayOf(255, 254, 250, 3, 12, 25, 99, 100, 101, 249, 0, 7, 8, 9, 1, 2, 4, 5, 6)
    var i = 0
    val rng = object : SecureRandom() {
      override fun nextBytes(bytes: ByteArray) {
        for (k in bytes.indices) bytes[k] = seq[i++ % seq.size].toByte()
      }
    }
    assertEquals("32590190", P2p.generateSessionCode(rng))
    assertEquals(8, P2p.generateSessionCode().length)
    assertTrue(P2p.generateSessionCode().all { it in '0'..'9' })
  }

  @Test fun normalizesWhatAPersonTypes() {
    assertEquals("48271935", P2p.normalizeSessionCode("4827 1935"))
    assertEquals("48271935", P2p.normalizeSessionCode(" 4827-1935\n"))
    assertEquals("48271935", P2p.normalizeSessionCode("４８２７ １９３５"))
    assertNull(P2p.normalizeSessionCode("4827193"))
    assertNull(P2p.normalizeSessionCode("482719355"))
    assertNull(P2p.normalizeSessionCode("4827 19a5"))
    assertNull(P2p.normalizeSessionCode(""))
  }

  @Test fun cleansNamesForTheOtherScreen() {
    assertEquals("Ada Lovelace", P2p.sanitizeName("  Ada\n  Lovelace‮ "))
    assertEquals(40, P2p.sanitizeName("x".repeat(100)).length)
    assertEquals("", P2p.sanitizeName("\u0000\u0007"))
    assertEquals(40, P2p.sanitizeName("😀".repeat(60)).codePointCount(0, P2p.sanitizeName("😀".repeat(60)).length))
  }

  @Test fun countsChunksAndWireBytes() {
    assertEquals(1, P2p.chunkCount(0))
    assertEquals(1, P2p.chunkCount(1))
    assertEquals(1, P2p.chunkCount(65_536))
    assertEquals(2, P2p.chunkCount(65_537))
    assertEquals(16L, P2p.wireBytes(0))
    assertEquals(65_552L, P2p.wireBytes(65_536))
    assertEquals(65_537L + 32, P2p.wireBytes(65_537))
    assertEquals(65_552, P2p.WIRE_CHUNK_BYTES)
  }

  @Test fun readsARangeHeaderOverTheWireBytes() {
    val wire = P2p.wireBytes(200_000) // 4 chunks
    assertEquals(0L..(wire - 1), P2p.parseRange(null, wire))
    assertEquals(0L..(wire - 1), P2p.parseRange("bytes=0-", wire))
    assertEquals((2L * 65_552)..(wire - 1), P2p.parseRange("bytes=${2 * 65_552}-", wire))
    assertEquals(65_552L..(wire - 1), P2p.parseRange("bytes=65552-${wire + 999}", wire))
    assertEquals(65_552L..100_000L, P2p.parseRange("bytes=65552-100000", wire))
    assertNull(P2p.parseRange("bytes=1-", wire)) // not at a chunk start
    assertNull(P2p.parseRange("bytes=$wire-", wire))
    assertNull(P2p.parseRange("bytes=-500", wire))
    assertNull(P2p.parseRange("bytes=0-1,5-9", wire))
    assertNull(P2p.parseRange("items=0-", wire))
  }

  @Test fun namesStoredFilesAfterTheIdNotTheSendersName() {
    assertEquals("p1.jpg", P2p.receivedFileName("p1", "image/jpeg"))
    assertEquals("p1.heic", P2p.receivedFileName("p1", "image/heic"))
    assertEquals("p1.img", P2p.receivedFileName("p1", "image/x-unknown"))
    assertTrue(P2p.isItemId("a-b_C9"))
    assertFalse(P2p.isItemId("../etc"))
    assertFalse(P2p.isItemId(""))
    assertFalse(P2p.isItemId("a".repeat(65)))
  }

  @Test fun base64UrlIsStrict() {
    assertEquals("-__-", Base64Url.encode(bytesOf(0xfb, 0xff, 0xfe)))
    for (n in listOf(0, 1, 2, 3, 4, 16, 31, 32, 65)) {
      val bytes = ByteArray(n) { (250 + it).toByte() }
      assertEquals(n, Base64Url.decode(Base64Url.encode(bytes))!!.size)
    }
    assertNull(Base64Url.decode("AA=="))
    assertNull(Base64Url.decode("A"))
    assertNull(Base64Url.decode("AB")) // trailing bits are not zero
    assertNull(Base64Url.decode("a+b/"))
    assertNotNull(Base64Url.decode(""))
  }

  @Test fun errorsMapToStatuses() {
    assertEquals(401, P2pErrors.httpStatus("unauthorized"))
    assertEquals(416, P2pErrors.httpStatus("range_invalid"))
    assertEquals(425, P2pErrors.httpStatus("not_ready"))
    assertEquals(500, P2pErrors.httpStatus("internal"))
    assertEquals("busy", P2pErrors.fromHttp("busy"))
    assertNull(P2pErrors.fromHttp("bogus"))
    assertNull(P2pErrors.fromHttp(null))
  }
}
