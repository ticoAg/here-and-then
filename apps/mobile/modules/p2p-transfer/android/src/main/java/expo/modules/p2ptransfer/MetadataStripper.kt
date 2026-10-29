package expo.modules.p2ptransfer

import java.io.InputStream
import java.io.OutputStream

/**
 * Removes the metadata blocks that can say where a photo was taken and that ExifInterface neither
 * lists nor removes reliably, without touching the pixels (docs/tech-stack.md 7.5, "图片处理"):
 *
 * - JPEG: every XMP segment (APP1 `http://ns.adobe.com/xap/1.0/` and the extension segments; XMP
 *   can repeat the GPS position, name a city, or hold the heading of a panorama, `GPano:Pose...`)
 *   and every APP13 segment (Photoshop resources, which is where IPTC keeps City, State, Country
 *   and Sublocation). The Exif segment stays; ExifInterface rewrites its GPS tags.
 * - PNG: the `eXIf`, `tEXt`, `zTXt` and `iTXt` chunks (`iTXt` carries XMP; ImageMagick's
 *   `Raw profile type exif` rides in `tEXt` / `zTXt`). The image data, palette, colour profile and
 *   animation chunks are copied byte for byte.
 *
 * Plain Kotlin on streams, so JVM tests cover it. A file that is not what its type says throws
 * `source_unavailable`.
 */
object MetadataStripper {
  private val XMP_IDENTIFIER = "http://ns.adobe.com/xap/1.0/\u0000".toByteArray(Charsets.ISO_8859_1)
  private val XMP_EXTENSION_IDENTIFIER = "http://ns.adobe.com/xmp/extension/\u0000".toByteArray(Charsets.ISO_8859_1)
  private val PNG_SIGNATURE = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
  private val PNG_DROPPED = setOf("eXIf", "tEXt", "zTXt", "iTXt")

  /** Whether the JPEG has XMP or IPTC/Photoshop segments. Reads the headers only. */
  fun jpegHasHiddenMetadata(input: InputStream): Boolean = filterJpeg(input, null)

  /** Copies the JPEG without its XMP and APP13 segments. Returns whether anything was dropped. */
  fun stripJpeg(input: InputStream, output: OutputStream): Boolean = filterJpeg(input, output)

  fun pngHasHiddenMetadata(input: InputStream): Boolean = filterPng(input, null)

  fun stripPng(input: InputStream, output: OutputStream): Boolean = filterPng(input, output)

  private fun startsWith(data: ByteArray, prefix: ByteArray): Boolean =
    data.size >= prefix.size && prefix.indices.all { data[it] == prefix[it] }

  private fun isHiddenSegment(marker: Int, payload: ByteArray): Boolean =
    marker == 0xED || (marker == 0xE1 && (startsWith(payload, XMP_IDENTIFIER) || startsWith(payload, XMP_EXTENSION_IDENTIFIER)))

  private fun filterJpeg(input: InputStream, output: OutputStream?): Boolean {
    if (input.read() != 0xFF || input.read() != 0xD8) throw P2pError("source_unavailable", "Not a JPEG")
    output?.write(byteArrayOf(0xFF.toByte(), 0xD8.toByte()))
    var found = false
    while (true) {
      val first = input.read()
      if (first < 0) break
      if (first != 0xFF) {
        // Not a marker: whatever follows is not ours to interpret; keep it as it is.
        output?.write(first)
        output?.let { input.copyTo(it) }
        break
      }
      var marker = input.read()
      while (marker == 0xFF) marker = input.read() // fill bytes
      if (marker < 0) break
      // Markers without a length: TEM, RSTn, SOI, EOI (and a stuffed 0x00, which cannot appear here).
      if (marker == 0x00 || marker == 0x01 || marker in 0xD0..0xD8 || marker == 0xD9) {
        output?.write(byteArrayOf(0xFF.toByte(), marker.toByte()))
        if (marker == 0xD9) {
          output?.let { input.copyTo(it) }
          break
        }
        continue
      }
      val high = input.read()
      val low = input.read()
      if (high < 0 || low < 0) throw P2pError("source_unavailable", "Truncated JPEG")
      val length = (high shl 8) or low
      if (length < 2) throw P2pError("source_unavailable", "Malformed JPEG segment")
      val payload = ByteArray(length - 2)
      var got = 0
      while (got < payload.size) {
        val n = input.read(payload, got, payload.size - got)
        if (n < 0) throw P2pError("source_unavailable", "Truncated JPEG segment")
        got += n
      }
      if (isHiddenSegment(marker, payload)) {
        found = true
      } else if (output != null) {
        output.write(byteArrayOf(0xFF.toByte(), marker.toByte(), (length shr 8).toByte(), length.toByte()))
        output.write(payload)
      }
      if (marker == 0xDA) {
        // The entropy-coded image data follows; it has no metadata.
        output?.let { input.copyTo(it) }
        break
      }
    }
    return found
  }

  private fun filterPng(input: InputStream, output: OutputStream?): Boolean {
    val signature = ByteArray(8)
    if (!readFully(input, signature) || !signature.contentEquals(PNG_SIGNATURE)) throw P2pError("source_unavailable", "Not a PNG")
    output?.write(signature)
    var found = false
    val header = ByteArray(8)
    val buffer = ByteArray(64 * 1024)
    while (true) {
      if (!readFully(input, header)) break
      val length = ((header[0].toLong() and 0xFF) shl 24) or ((header[1].toLong() and 0xFF) shl 16) or
        ((header[2].toLong() and 0xFF) shl 8) or (header[3].toLong() and 0xFF)
      val type = String(header, 4, 4, Charsets.ISO_8859_1)
      if (length > Int.MAX_VALUE) throw P2pError("source_unavailable", "Malformed PNG chunk")
      val drop = type in PNG_DROPPED
      if (drop) found = true else output?.write(header)
      // The chunk data and its 4-byte CRC: skipped when dropped or only scanned, else copied.
      var left = length + 4
      if (drop || output == null) {
        if (!input.skipFully(left)) throw P2pError("source_unavailable", "Truncated PNG")
      } else {
        while (left > 0) {
          val n = input.read(buffer, 0, minOf(left, buffer.size.toLong()).toInt())
          if (n < 0) throw P2pError("source_unavailable", "Truncated PNG")
          output.write(buffer, 0, n)
          left -= n
        }
      }
      if (type == "IEND") {
        output?.let { input.copyTo(it) }
        break
      }
      // Scanning needs no more than the chunks before the pixels: the metadata chunks come first, but
      // a text chunk after IDAT is legal, so a scan reads on (skipping the data) until IEND.
    }
    return found
  }

  private fun readFully(input: InputStream, into: ByteArray): Boolean {
    var got = 0
    while (got < into.size) {
      val n = input.read(into, got, into.size - got)
      if (n < 0) return false
      got += n
    }
    return true
  }
}
