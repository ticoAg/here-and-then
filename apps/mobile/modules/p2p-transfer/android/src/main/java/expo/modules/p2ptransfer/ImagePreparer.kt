package expo.modules.p2ptransfer

import android.content.ContentResolver
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.net.Uri
import android.provider.OpenableColumns
import androidx.exifinterface.media.ExifInterface
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest

/** A file read from a content URI on demand (the original is never copied up front). */
private class ContentSource(
  private val resolver: ContentResolver,
  private val uri: Uri,
  override val bytes: Long,
) : ByteSource {
  override fun open(offset: Long): InputStream {
    val input = try {
      resolver.openInputStream(uri)
    } catch (e: IOException) {
      throw P2pError("source_unavailable", "Cannot open the original", e)
    } catch (e: SecurityException) {
      throw P2pError("source_unavailable", "No access to the original", e)
    } ?: throw P2pError("source_unavailable", "Cannot open the original")
    if (offset > 0 && !input.skipFully(offset)) {
      input.close()
      throw P2pError("source_unavailable", "The original is shorter than when it was prepared")
    }
    return input
  }
}

private class FileSource(private val file: File) : ByteSource {
  override val bytes: Long = file.length()

  override fun open(offset: Long): InputStream {
    val input = FileInputStream(file)
    if (offset > 0 && !input.skipFully(offset)) {
      input.close()
      throw P2pError("source_unavailable", "The prepared file is shorter than expected")
    }
    return input
  }
}

/**
 * Turns an offered original into the file that is sent: the original itself when nothing has to
 * change, else a temp copy with its EXIF rewritten, or a resized JPEG (docs/tech-stack.md 7.5,
 * "图片处理"). Blocking; the sender calls it from its prepare thread.
 */
class ImagePreparer(private val context: Context) : ItemPreparer {
  private class Source(
    val width: Int,
    val height: Int,
    val mime: String,
    val orientation: Int,
    val exif: ExifInterface?,
    /** XMP, IPTC / Photoshop segments or PNG text chunks are present; null when the container could not be read. */
    val hiddenMetadata: Boolean?,
  )

  override fun prepare(item: SourceItem, quality: String, tempDir: File): PreparedItem {
    val uri = Uri.parse(item.uri)
    if (uri.scheme != "content") throw P2pError("source_unavailable", "Only content:// originals can be offered")
    val resolver = context.contentResolver
    tempDir.mkdirs()
    val source = readSource(resolver, uri, item)
    val resize = ImageRules.needsResize(quality, source.width, source.height)
    // ExifInterface neither reads nor writes the XMP of a WebP, so a WebP cannot be shown to be free of a position: it is
    // re-encoded. So is a JPEG or PNG whose blocks cannot be walked (`hiddenMetadata` null).
    val exifChange = source.mime == "image/webp" || source.hiddenMetadata == null ||
      (source.exif?.let { exifNeedsChange(it, item, source.hiddenMetadata) } ?: (item.metadata == "strip" || item.lat != null || item.heading != null))

    val result: Prepared = when {
      resize -> reencode(resolver, uri, item, source, tempDir, resize = true)
      exifChange && source.hiddenMetadata != null && source.mime in ImageRules.EXIF_WRITABLE_MIMES -> rewriteExif(resolver, uri, item, source, tempDir)
      exifChange -> reencode(resolver, uri, item, source, tempDir, resize = false)
      else -> passthrough(resolver, uri, source)
    }
    if (result.bytes > P2p.MAX_ITEM_BYTES) {
      result.tempFile?.delete()
      throw P2pError("source_unavailable", "The file is larger than ${P2p.MAX_ITEM_BYTES} bytes")
    }
    val withMetadata = item.metadata == "write"
    val manifest = ManifestItem(
      id = item.id,
      name = manifestName(displayNameOf(resolver, uri) ?: item.name, item.id),
      bytes = result.bytes,
      mime = result.mime,
      width = result.width,
      height = result.height,
      takenAt = item.takenAt,
      offsetMin = item.offsetMin,
      lat = if (withMetadata && item.lat != null && item.lng != null) item.lat else null,
      lng = if (withMetadata && item.lat != null && item.lng != null) item.lng else null,
      heading = if (withMetadata) item.heading else null,
      sha256 = result.sha256,
      nonce = Base64Url.encode(P2p.randomBytes(P2p.NONCE_BYTES)),
    )
    val sourceOut: ByteSource = result.tempFile?.let { FileSource(it) } ?: ContentSource(resolver, uri, result.bytes)
    return PreparedItem(manifest, sourceOut, result.tempFile)
  }

  /**
   * The real file name from the provider (`OpenableColumns.DISPLAY_NAME`); the name in the offered
   * item is only a hint. The mime type comes from decoding the file, the size from reading it.
   */
  private fun displayNameOf(resolver: ContentResolver, uri: Uri): String? = try {
    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
      if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getString(0)?.takeIf { it.isNotBlank() } else null
    }
  } catch (_: RuntimeException) {
    null
  }

  private class Prepared(val bytes: Long, val sha256: String, val mime: String, val width: Int, val height: Int, val tempFile: File?)

  // ---- reading the original ------------------------------------------------------------------

  private fun readSource(resolver: ContentResolver, uri: Uri, item: SourceItem): Source {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    try {
      resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
        ?: throw P2pError("source_unavailable", "Cannot open the original")
    } catch (e: IOException) {
      throw P2pError("source_unavailable", "Cannot read the original", e)
    } catch (e: SecurityException) {
      throw P2pError("source_unavailable", "No access to the original", e)
    }
    var exif: ExifInterface? = null
    try {
      resolver.openInputStream(uri)?.use { exif = ExifInterface(it) }
    } catch (_: IOException) {
      // No EXIF (or a format ExifInterface cannot read) is fine: nothing to strip, and a write re-encodes.
    } catch (_: RuntimeException) {
    }
    var width = options.outWidth
    var height = options.outHeight
    if (width <= 0 || height <= 0) {
      width = exif?.getAttributeInt(ExifInterface.TAG_IMAGE_WIDTH, 0) ?: 0
      height = exif?.getAttributeInt(ExifInterface.TAG_IMAGE_LENGTH, 0) ?: 0
    }
    if (width <= 0 || height <= 0) throw P2pError("source_unavailable", "Not a readable image")
    val mime = (options.outMimeType ?: item.mime).lowercase()
    if (!P2p.MIME.matches(mime)) throw P2pError("source_unavailable", "Unsupported image type $mime")
    val orientation = exif?.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) ?: ExifInterface.ORIENTATION_NORMAL
    return Source(width, height, mime, orientation, exif, hiddenMetadataOf(resolver, uri, mime, exif))
  }

  /**
   * Whether the file carries XMP, IPTC or PNG text, none of which ExifInterface lists. JPEG and PNG
   * are walked by [MetadataStripper]; for the other formats ExifInterface's XMP is the best there is.
   */
  private fun hiddenMetadataOf(resolver: ContentResolver, uri: Uri, mime: String, exif: ExifInterface?): Boolean? {
    val scan: ((InputStream) -> Boolean)? = when (mime) {
      "image/jpeg" -> MetadataStripper::jpegHasHiddenMetadata
      "image/png" -> MetadataStripper::pngHasHiddenMetadata
      else -> null
    }
    if (scan == null) {
      return try {
        exif?.getAttributeBytes(ExifInterface.TAG_XMP) != null
      } catch (_: RuntimeException) {
        null
      }
    }
    return try {
      resolver.openInputStream(uri)?.use(scan)
    } catch (_: P2pError) {
      null
    } catch (_: IOException) {
      null
    }
  }

  private fun exifNeedsChange(exif: ExifInterface, item: SourceItem, hiddenMetadata: Boolean?): Boolean {
    val hasGps = ImageRules.GPS_TAGS.any { exif.getAttribute(it) != null }
    val latLong = exif.latLong
    val heading = exif.getAttributeDouble(ExifInterface.TAG_GPS_IMG_DIRECTION, Double.NaN).takeIf { !it.isNaN() }
    return ImageRules.exifNeedsChange(
      item.metadata,
      hasGps,
      hiddenMetadata == true,
      latLong?.get(0),
      latLong?.get(1),
      heading,
      item.lat,
      item.lng,
      item.heading,
    )
  }

  // ---- the three ways to produce the file ----------------------------------------------------

  private fun passthrough(resolver: ContentResolver, uri: Uri, source: Source): Prepared {
    val md = MessageDigest.getInstance("SHA-256")
    var total = 0L
    try {
      resolver.openInputStream(uri)?.use { input ->
        val buffer = ByteArray(64 * 1024)
        while (true) {
          val n = input.read(buffer)
          if (n < 0) break
          md.update(buffer, 0, n)
          total += n
        }
      } ?: throw P2pError("source_unavailable", "Cannot open the original")
    } catch (e: IOException) {
      throw P2pError("source_unavailable", "Cannot read the original", e)
    }
    val (w, h) = ImageRules.displayedSize(source.width, source.height, source.orientation)
    return Prepared(total, P2p.hex(md.digest()), source.mime, w, h, null)
  }

  /**
   * Copies the original to a temp file without its XMP / IPTC / PNG text ([MetadataStripper], the
   * pixels untouched), then rewrites its GPS and heading tags there (JPEG, PNG).
   */
  private fun rewriteExif(resolver: ContentResolver, uri: Uri, item: SourceItem, source: Source, tempDir: File): Prepared {
    val temp = File(tempDir, "${item.id}.part")
    var done = false
    try {
      val input = resolver.openInputStream(uri) ?: throw P2pError("source_unavailable", "Cannot open the original")
      input.use { stream ->
        FileOutputStream(temp).use { out ->
          if (source.mime == "image/png") MetadataStripper.stripPng(stream, out) else MetadataStripper.stripJpeg(stream, out)
        }
      }
      val exif = ExifInterface(temp.absolutePath)
      applyPosition(exif, item)
      exif.saveAttributes()
      val (w, h) = ImageRules.displayedSize(source.width, source.height, source.orientation)
      val prepared = describe(temp, source.mime, w, h)
      done = true
      return prepared
    } catch (e: IOException) {
      throw P2pError("source_unavailable", "Cannot rewrite the EXIF of the original", e)
    } finally {
      if (!done) temp.delete()
    }
  }

  /** Decodes (sampled), applies the EXIF orientation, optionally scales to the long edge and writes a JPEG. */
  private fun reencode(resolver: ContentResolver, uri: Uri, item: SourceItem, source: Source, tempDir: File, resize: Boolean): Prepared {
    val temp = File(tempDir, "${item.id}.part")
    var decoded: Bitmap? = null
    var oriented: Bitmap? = null
    var done = false
    try {
      val options = BitmapFactory.Options().apply {
        inSampleSize = if (resize) ImageRules.sampleSize(source.width, source.height) else 1
        inPreferredConfig = Bitmap.Config.ARGB_8888
      }
      decoded = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
        ?: throw P2pError("source_unavailable", "The original cannot be decoded")
      val matrix = Matrix()
      val exif = source.exif
      val flipped = exif?.isFlipped ?: false
      val degrees = exif?.rotationDegrees ?: 0
      if (flipped) matrix.postScale(-1f, 1f)
      if (degrees != 0) matrix.postRotate(degrees.toFloat())
      if (resize) {
        val scale = ImageRules.scaleFor(decoded.width, decoded.height)
        if (scale < 1f) matrix.postScale(scale, scale)
      }
      oriented = if (matrix.isIdentity) decoded else Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
      val flat = if (oriented.hasAlpha()) flatten(oriented) else oriented
      val jpegQuality = if (resize) P2p.RESIZE_JPEG_QUALITY else P2p.REENCODE_JPEG_QUALITY
      FileOutputStream(temp).use { out ->
        if (!flat.compress(Bitmap.CompressFormat.JPEG, jpegQuality, out)) throw P2pError("internal", "JPEG encoding failed")
      }
      val width = flat.width
      val height = flat.height
      if (flat !== oriented) flat.recycle()
      // The new file keeps only when and with what it was taken; the position follows the metadata option.
      val out = ExifInterface(temp.absolutePath)
      copyTag(exif, out, ExifInterface.TAG_DATETIME_ORIGINAL)
      copyTag(exif, out, ExifInterface.TAG_OFFSET_TIME_ORIGINAL)
      copyTag(exif, out, ExifInterface.TAG_MAKE)
      copyTag(exif, out, ExifInterface.TAG_MODEL)
      applyPosition(out, item)
      out.saveAttributes()
      val prepared = describe(temp, "image/jpeg", width, height)
      done = true
      return prepared
    } catch (e: IOException) {
      throw P2pError("source_unavailable", "Cannot re-encode the original", e)
    } catch (e: OutOfMemoryError) {
      throw P2pError("internal", "Not enough memory to resize the photo", e)
    } finally {
      if (!done) temp.delete()
      if (oriented != null && oriented !== decoded) oriented.recycle()
      decoded?.recycle()
    }
  }

  private fun flatten(bitmap: Bitmap): Bitmap {
    val flat = Bitmap.createBitmap(bitmap.width, bitmap.height, Bitmap.Config.ARGB_8888)
    Canvas(flat).apply {
      drawColor(Color.WHITE)
      drawBitmap(bitmap, 0f, 0f, null)
    }
    return flat
  }

  private fun copyTag(from: ExifInterface?, to: ExifInterface, tag: String) {
    from?.getAttribute(tag)?.let { to.setAttribute(tag, it) }
  }

  /** Removes every GPS tag (XMP and IPTC are gone already, see [MetadataStripper]), then writes the position `item` asks for. */
  private fun applyPosition(exif: ExifInterface, item: SourceItem) {
    for (tag in ImageRules.GPS_TAGS) exif.setAttribute(tag, null)
    if (item.metadata != "write") return
    if (item.lat != null && item.lng != null) exif.setLatLong(item.lat, item.lng)
    if (item.heading != null) {
      exif.setAttribute(ExifInterface.TAG_GPS_IMG_DIRECTION, ImageRules.headingRational(item.heading))
      exif.setAttribute(ExifInterface.TAG_GPS_IMG_DIRECTION_REF, "T")
    }
  }

  private fun describe(file: File, mime: String, width: Int, height: Int): Prepared {
    val md = MessageDigest.getInstance("SHA-256")
    FileInputStream(file).use { input ->
      val buffer = ByteArray(64 * 1024)
      while (true) {
        val n = input.read(buffer)
        if (n < 0) break
        md.update(buffer, 0, n)
      }
    }
    return Prepared(file.length(), P2p.hex(md.digest()), mime, width, height, file)
  }
}
