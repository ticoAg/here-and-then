package expo.modules.mediaindex

/**
 * Pure helpers for folder (SAF) sources. Nothing here touches Android APIs, so it runs in plain
 * JVM unit tests.
 */

/**
 * The platform-neutral `sourceId` of a photo found through a folder: `<authority>/<documentId>`,
 * for example `com.android.externalstorage.documents/primary:DCIM/Sony/IMG_0001.JPG`. It names
 * the document, not the folder grant it was found through, so the same file reached through two
 * grants is one photo. Never a content:// URI: URIs are built from it at run time.
 */
object FolderSourceId {
  fun format(authority: String, documentId: String): String = "$authority/$documentId"

  /** `(authority, documentId)`, or null if this is not a folder source id. Authorities have no `/`. */
  fun parse(sourceId: String): Pair<String, String>? {
    val i = sourceId.indexOf('/')
    if (i <= 0 || i == sourceId.length - 1) return null
    return sourceId.substring(0, i) to sourceId.substring(i + 1)
  }
}

/** Change token of a file: lets the next scan skip reading EXIF of files that did not change. */
object FolderFingerprint {
  /** `<size>:<lastModified>`; null if the provider reports neither, so nothing is ever skipped. */
  fun of(sizeBytes: Long?, lastModifiedMs: Long?): String? {
    if (sizeBytes == null && lastModifiedMs == null) return null
    return "${sizeBytes ?: -1}:${lastModifiedMs ?: -1}"
  }

  fun unchanged(known: String?, current: String?): Boolean = known != null && current != null && known == current
}

/** Which directory entries a folder scan looks at. */
object FolderFilter {
  /** DocumentsContract.Document.MIME_TYPE_DIR */
  const val DIRECTORY_MIME = "vnd.android.document/directory"

  fun isDirectory(mime: String?): Boolean = mime == DIRECTORY_MIME

  /** Images that can carry EXIF. SVG and GIF cannot, so they are not indexed as photos. */
  fun isImage(mime: String?): Boolean {
    if (mime == null || !mime.startsWith("image/")) return false
    return mime != "image/svg+xml" && mime != "image/gif"
  }

  /** Hidden entries, which include `.thumbnails` and Android's `.trashed-<time>-<name>` files. */
  fun isHidden(name: String?): Boolean = name != null && name.startsWith(".")
}

/** Display values for a picked folder, derived from the tree document id. */
object FolderPaths {
  /**
   * Path segments below the volume of a tree document id: `primary:DCIM/Sony_A7IV` gives
   * `[DCIM, Sony_A7IV]`; the volume root `primary:` gives `[]`. Ids without a `:` give `[]`.
   */
  fun segments(treeDocumentId: String): List<String> {
    val i = treeDocumentId.indexOf(':')
    if (i < 0) return emptyList()
    return treeDocumentId.substring(i + 1).split('/').filter { it.isNotEmpty() }
  }

  /** `/`-separated path for display and storage; the app turns the slashes into breadcrumbs. */
  fun path(treeDocumentId: String): String = segments(treeDocumentId).joinToString("/")

  /** The provider's display name when it has one, else the last path segment, else the raw id. */
  fun name(treeDocumentId: String, displayName: String?): String =
    displayName?.trim()?.takeIf { it.isNotEmpty() }
      ?: segments(treeDocumentId).lastOrNull()
      ?: treeDocumentId
}

/** File names of cached thumbnails. */
object ThumbnailNames {
  /** Deterministic, filesystem-safe and distinct per kind, id and size. */
  fun fileName(sourceKind: String, sourceId: String, maxSizePx: Int): String {
    val digest = java.security.MessageDigest.getInstance("SHA-1")
      .digest("$sourceKind|$sourceId".toByteArray(Charsets.UTF_8))
    val hex = digest.joinToString("") { "%02x".format(it) }
    return "${hex}_$maxSizePx.jpg"
  }
}
