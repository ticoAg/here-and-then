package expo.modules.p2ptransfer

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import java.io.File
import java.io.IOException

/** Names for files in the system photo library. */
object LibraryNames {
  private val EXTENSIONS = mapOf(
    "image/jpeg" to "jpg",
    "image/png" to "png",
    "image/webp" to "webp",
    "image/heic" to "heic",
    "image/heif" to "heif",
    "image/gif" to "gif",
    "image/avif" to "avif",
    "image/bmp" to "bmp",
  )

  /** A safe display name that ends in an extension that matches the mime type. */
  fun displayName(name: String, mime: String): String {
    val cleaned = P2p.cleanText(name).replace(Regex("[\\\\/:*?\"<>|]"), "_").trim('.', ' ').take(100)
    val base = cleaned.ifEmpty { "photo" }
    val extension = EXTENSIONS[mime] ?: return base
    val lower = base.lowercase()
    val hasExtension = lower.endsWith(".$extension") || (extension == "jpg" && lower.endsWith(".jpeg"))
    return if (hasExtension) base else "$base.$extension"
  }
}

/** Copies a received file into `Pictures/HereAndThen` (docs/tech-stack.md 7.5, decision 1). */
class LibrarySaver(context: Context) {
  private val resolver = context.applicationContext.contentResolver

  /** Returns the new `content://` URI. The IS_PENDING dance keeps the half-written file out of other apps' sight. */
  fun save(file: File, displayName: String, mime: String): String {
    val collection: Uri = if (Build.VERSION.SDK_INT >= 29) {
      MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
    } else {
      MediaStore.Images.Media.EXTERNAL_CONTENT_URI
    }
    val values = ContentValues().apply {
      put(MediaStore.Images.Media.DISPLAY_NAME, LibraryNames.displayName(displayName, mime))
      put(MediaStore.Images.Media.MIME_TYPE, mime)
      put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/HereAndThen")
      put(MediaStore.Images.Media.IS_PENDING, 1)
    }
    val uri = resolver.insert(collection, values) ?: throw P2pError("internal", "The photo library refused the new photo")
    try {
      resolver.openOutputStream(uri, "w")?.use { out -> file.inputStream().use { it.copyTo(out) } }
        ?: throw P2pError("internal", "Cannot write to the photo library")
      resolver.update(
        uri,
        ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) },
        null,
        null,
      )
    } catch (e: IOException) {
      runCatching { resolver.delete(uri, null, null) }
      throw P2pError(if (e.message.orEmpty().contains("ENOSPC")) "disk_full" else "internal", e.message, e)
    } catch (e: P2pError) {
      runCatching { resolver.delete(uri, null, null) }
      throw e
    }
    return uri.toString()
  }
}
