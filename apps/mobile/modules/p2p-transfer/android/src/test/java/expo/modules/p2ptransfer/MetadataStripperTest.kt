package expo.modules.p2ptransfer

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The blocks that can carry a place and that ExifInterface does not list: XMP, IPTC (APP13) and PNG text. */
class MetadataStripperTest {
  private fun jpegSegment(marker: Int, payload: ByteArray): ByteArray =
    byteArrayOf(0xFF.toByte(), marker.toByte(), ((payload.size + 2) shr 8).toByte(), (payload.size + 2).toByte()) + payload

  private val soi = byteArrayOf(0xFF.toByte(), 0xD8.toByte())
  private val eoi = byteArrayOf(0xFF.toByte(), 0xD9.toByte())
  private val jfif = jpegSegment(0xE0, "JFIF\u0000\u0001\u0001\u0000\u0000\u0001\u0000\u0001\u0000\u0000".toByteArray(Charsets.ISO_8859_1))
  private val exif = jpegSegment(0xE1, "Exif\u0000\u0000II*\u0000".toByteArray(Charsets.ISO_8859_1) + patternBytes(40, 1))
  private val xmp = jpegSegment(0xE1, "http://ns.adobe.com/xap/1.0/\u0000<x:xmpmeta><exif:GPSLatitude>35,40N</exif:GPSLatitude></x:xmpmeta>".toByteArray(Charsets.ISO_8859_1))
  private val xmpExtension = jpegSegment(0xE1, "http://ns.adobe.com/xmp/extension/\u0000".toByteArray(Charsets.ISO_8859_1) + patternBytes(30, 2))
  private val iptc = jpegSegment(0xED, "Photoshop 3.0\u0000".toByteArray(Charsets.ISO_8859_1) + "8BIM City=Tokyo".toByteArray())
  private val icc = jpegSegment(0xE2, "ICC_PROFILE\u0000".toByteArray(Charsets.ISO_8859_1) + patternBytes(50, 3))
  private val tables = jpegSegment(0xDB, patternBytes(20, 4))
  private val comment = jpegSegment(0xFE, "hello".toByteArray())

  /** Entropy-coded data, with a stuffed 0xFF 0x00 and a restart marker in it, which must not be read as segments. */
  private val scanData = byteArrayOf(1, 2, 0xFF.toByte(), 0, 3, 0xFF.toByte(), 0xD0.toByte(), 4, 0xFF.toByte(), 0xE1.toByte(), 0, 5, 6)
  private val scan = jpegSegment(0xDA, byteArrayOf(1, 1, 0, 0, 63, 0)) + scanData + eoi

  private fun jpeg(vararg parts: ByteArray) = soi + parts.fold(ByteArray(0)) { a, b -> a + b } + scan

  private fun strip(data: ByteArray, png: Boolean = false): Pair<Boolean, ByteArray> {
    val out = ByteArrayOutputStream()
    val found = if (png) MetadataStripper.stripPng(ByteArrayInputStream(data), out) else MetadataStripper.stripJpeg(ByteArrayInputStream(data), out)
    return found to out.toByteArray()
  }

  @Test fun dropsXmpAndIptcFromAJpegAndKeepsEverythingElseByteForByte() {
    val original = jpeg(jfif, exif, xmp, xmpExtension, iptc, icc, tables, comment)
    assertTrue(MetadataStripper.jpegHasHiddenMetadata(ByteArrayInputStream(original)))
    val (found, stripped) = strip(original)
    assertTrue(found)
    assertArrayEquals(jpeg(jfif, exif, icc, tables, comment), stripped)
    assertFalse(MetadataStripper.jpegHasHiddenMetadata(ByteArrayInputStream(stripped)))
  }

  @Test fun aCleanJpegComesOutIdentical() {
    val original = jpeg(jfif, exif, icc, tables)
    assertFalse(MetadataStripper.jpegHasHiddenMetadata(ByteArrayInputStream(original)))
    val (found, stripped) = strip(original)
    assertFalse(found)
    assertArrayEquals(original, stripped)
  }

  @Test fun theGpsExifSegmentIsLeftToExifInterface() {
    // Only XMP / APP13 are dropped here; the Exif segment (with its GPS IFD) is rewritten by ExifInterface.
    val (_, stripped) = strip(jpeg(exif, xmp))
    assertTrue(String(stripped, Charsets.ISO_8859_1).contains("Exif"))
    assertFalse(String(stripped, Charsets.ISO_8859_1).contains("GPSLatitude"))
  }

  @Test fun anXmpApp1WithoutTheXmpIdentifierIsNotXmp() {
    val other = jpegSegment(0xE1, "Something else\u0000".toByteArray(Charsets.ISO_8859_1))
    val (found, stripped) = strip(jpeg(other))
    assertFalse(found)
    assertArrayEquals(jpeg(other), stripped)
  }

  @Test fun refusesWhatIsNotAJpegOrIsCutOff() {
    assertEquals("source_unavailable", assertThrows(P2pError::class.java) { strip("GIF89a".toByteArray()) }.code)
    assertEquals("source_unavailable", assertThrows(P2pError::class.java) { strip(soi + byteArrayOf(0xFF.toByte(), 0xE1.toByte(), 0x00, 0x20, 1, 2)) }.code)
  }

  // ---- PNG ----------------------------------------------------------------------------------

  private val pngSignature = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)

  private fun chunk(type: String, data: ByteArray): ByteArray =
    byteArrayOf((data.size shr 24).toByte(), (data.size shr 16).toByte(), (data.size shr 8).toByte(), data.size.toByte()) +
      type.toByteArray(Charsets.ISO_8859_1) + data + byteArrayOf(9, 9, 9, 9) // the CRC is not checked here

  private val ihdr = chunk("IHDR", patternBytes(13, 5))
  private val idat = chunk("IDAT", patternBytes(100_000, 6))
  private val iend = chunk("IEND", ByteArray(0))
  private val pngExif = chunk("eXIf", "MM\u0000*GPS".toByteArray(Charsets.ISO_8859_1))
  private val pngXmp = chunk("iTXt", "XML:com.adobe.xmp\u0000\u0000\u0000\u0000\u0000<x:xmpmeta/>".toByteArray(Charsets.ISO_8859_1))
  private val pngText = chunk("tEXt", "Raw profile type exif\u0000...".toByteArray(Charsets.ISO_8859_1))
  private val pngZ = chunk("zTXt", "Comment\u0000\u0000xx".toByteArray(Charsets.ISO_8859_1))
  private val gama = chunk("gAMA", byteArrayOf(0, 1, 0x86.toByte(), 0xA0.toByte()))
  private val srgb = chunk("sRGB", byteArrayOf(0))

  private fun png(vararg parts: ByteArray) = pngSignature + parts.fold(ByteArray(0)) { a, b -> a + b }

  @Test fun dropsExifAndTextChunksFromAPngAndKeepsThePixels() {
    val original = png(ihdr, gama, pngExif, srgb, pngXmp, pngText, idat, pngZ, iend)
    assertTrue(MetadataStripper.pngHasHiddenMetadata(ByteArrayInputStream(original)))
    val (found, stripped) = strip(original, png = true)
    assertTrue(found)
    assertArrayEquals(png(ihdr, gama, srgb, idat, iend), stripped)
    assertFalse(MetadataStripper.pngHasHiddenMetadata(ByteArrayInputStream(stripped)))
  }

  @Test fun aCleanPngComesOutIdentical() {
    val original = png(ihdr, srgb, idat, iend)
    assertFalse(MetadataStripper.pngHasHiddenMetadata(ByteArrayInputStream(original)))
    val (found, stripped) = strip(original, png = true)
    assertFalse(found)
    assertArrayEquals(original, stripped)
  }

  @Test fun refusesWhatIsNotAPngOrIsCutOff() {
    assertEquals("source_unavailable", assertThrows(P2pError::class.java) { strip(jpeg(jfif), png = true) }.code)
    assertEquals("source_unavailable", assertThrows(P2pError::class.java) { strip(png(ihdr, idat).copyOf(200), png = true) }.code)
  }

  @Test fun theRulesThatDecideWhetherAnOriginalCanBeSentAsItIs() {
    fun strip(gps: Boolean, hidden: Boolean) = ImageRules.exifNeedsChange("strip", gps, hidden, null, null, null, null, null, null)
    assertFalse(strip(gps = false, hidden = false))
    // Any XMP / IPTC / PNG text forces a rewrite, whatever it says: it can name the place in words.
    assertTrue(strip(gps = false, hidden = true))
    assertTrue(ImageRules.exifNeedsChange("write", true, true, 35.5, 139.5, null, 35.5, 139.5, null))
  }
}
