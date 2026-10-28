package expo.modules.mediaindex

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FolderLogicTest {
  private val externalStorage = "com.android.externalstorage.documents"

  @Test fun sourceIdIsAuthorityAndDocumentIdNeverAUri() {
    val id = FolderSourceId.format(externalStorage, "primary:DCIM/Sony A7IV/IMG_0001.JPG")
    assertEquals("com.android.externalstorage.documents/primary:DCIM/Sony A7IV/IMG_0001.JPG", id)
    assertFalse(id.startsWith("content://"))
    assertEquals(externalStorage to "primary:DCIM/Sony A7IV/IMG_0001.JPG", FolderSourceId.parse(id))
  }

  @Test fun sourceIdParsingRejectsOtherKinds() {
    assertNull(FolderSourceId.parse("external_primary:42")) // a MediaStore id
    assertNull(FolderSourceId.parse("/primary:x"))
    assertNull(FolderSourceId.parse("authority/"))
    assertEquals("a.b" to "msf:12", FolderSourceId.parse("a.b/msf:12"))
  }

  @Test fun fingerprintCombinesSizeAndModificationTime() {
    assertEquals("2048:1714000000000", FolderFingerprint.of(2048L, 1714000000000L))
    assertEquals("2048:-1", FolderFingerprint.of(2048L, null))
    assertEquals("-1:5", FolderFingerprint.of(null, 5L))
    assertNull(FolderFingerprint.of(null, null))
  }

  @Test fun onlyAnUnchangedKnownFingerprintSkipsTheRead() {
    assertTrue(FolderFingerprint.unchanged("10:20", "10:20"))
    assertFalse(FolderFingerprint.unchanged("10:20", "10:21"))
    assertFalse(FolderFingerprint.unchanged(null, "10:20")) // not indexed yet
    assertFalse(FolderFingerprint.unchanged("10:20", null)) // provider gives no token: always read
  }

  @Test fun filterKeepsPhotosAndSkipsHiddenAndNonPhotos() {
    assertTrue(FolderFilter.isImage("image/jpeg"))
    assertTrue(FolderFilter.isImage("image/heic"))
    assertTrue(FolderFilter.isImage("image/x-adobe-dng"))
    assertFalse(FolderFilter.isImage("image/svg+xml"))
    assertFalse(FolderFilter.isImage("image/gif"))
    assertFalse(FolderFilter.isImage("video/mp4"))
    assertFalse(FolderFilter.isImage(null))
    assertTrue(FolderFilter.isDirectory("vnd.android.document/directory"))
    assertFalse(FolderFilter.isDirectory("image/jpeg"))
    assertTrue(FolderFilter.isHidden(".thumbnails"))
    assertTrue(FolderFilter.isHidden(".trashed-1714000000-IMG_1.jpg"))
    assertFalse(FolderFilter.isHidden("IMG_1.jpg"))
    assertFalse(FolderFilter.isHidden(null))
  }

  @Test fun pathAndNameFromATreeDocumentId() {
    assertEquals(listOf("DCIM", "Sony_A7IV"), FolderPaths.segments("primary:DCIM/Sony_A7IV"))
    assertEquals("DCIM/Sony_A7IV", FolderPaths.path("primary:DCIM/Sony_A7IV"))
    assertEquals("Sony_A7IV", FolderPaths.name("primary:DCIM/Sony_A7IV", null))
    assertEquals("Sony_A7IV", FolderPaths.name("primary:DCIM/Sony_A7IV", "  "))
    assertEquals("Camera roll", FolderPaths.name("primary:DCIM/x", "Camera roll"))
  }

  @Test fun volumeRootsAndOpaqueIds() {
    assertEquals(emptyList<String>(), FolderPaths.segments("primary:"))
    assertEquals("", FolderPaths.path("primary:"))
    assertEquals("Internal storage", FolderPaths.name("primary:", "Internal storage"))
    assertEquals("primary:", FolderPaths.name("primary:", null))
    assertEquals(listOf("Photos"), FolderPaths.segments("1234-ABCD:Photos/"))
    assertEquals(emptyList<String>(), FolderPaths.segments("opaque"))
  }

  @Test fun thumbnailFileNamesAreStableSafeAndDistinct() {
    val a = ThumbnailNames.fileName("folder", "com.android.externalstorage.documents/primary:DCIM/a b.jpg", 256)
    assertEquals(a, ThumbnailNames.fileName("folder", "com.android.externalstorage.documents/primary:DCIM/a b.jpg", 256))
    assertTrue(Regex("^[0-9a-f]{40}_256\\.jpg$").matches(a))
    assertNotEquals(a, ThumbnailNames.fileName("folder", "com.android.externalstorage.documents/primary:DCIM/a b.jpg", 512))
    assertNotEquals(a, ThumbnailNames.fileName("mediastore", "com.android.externalstorage.documents/primary:DCIM/a b.jpg", 256))
  }
}
