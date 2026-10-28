package expo.modules.mediaindex


/** Normalised permission state shared with JS: `full`, `limited`, `denied`, `notDetermined`. */
object PermissionLogic {
  const val READ_MEDIA_IMAGES = "android.permission.READ_MEDIA_IMAGES"
  const val READ_MEDIA_VIDEO = "android.permission.READ_MEDIA_VIDEO"
  const val READ_MEDIA_VISUAL_USER_SELECTED = "android.permission.READ_MEDIA_VISUAL_USER_SELECTED"
  const val ACCESS_MEDIA_LOCATION = "android.permission.ACCESS_MEDIA_LOCATION"
  const val READ_EXTERNAL_STORAGE = "android.permission.READ_EXTERNAL_STORAGE"

  /** Permissions to request on this API level. minSdk is 30, so API 30 to 32 use the legacy one. */
  fun permissionsToRequest(sdkInt: Int): List<String> = when {
    sdkInt >= 34 -> listOf(READ_MEDIA_IMAGES, READ_MEDIA_VIDEO, READ_MEDIA_VISUAL_USER_SELECTED, ACCESS_MEDIA_LOCATION)
    sdkInt == 33 -> listOf(READ_MEDIA_IMAGES, READ_MEDIA_VIDEO, ACCESS_MEDIA_LOCATION)
    else -> listOf(READ_EXTERNAL_STORAGE, ACCESS_MEDIA_LOCATION)
  }

  /**
   * Android cannot tell "never asked" from "denied", so the caller records whether a request was
   * ever made. Android 14+ partial access (only VISUAL_USER_SELECTED granted) is `limited`.
   */
  fun state(sdkInt: Int, granted: Set<String>, requestedBefore: Boolean): String {
    val full = if (sdkInt >= 33) READ_MEDIA_IMAGES in granted else READ_EXTERNAL_STORAGE in granted
    return when {
      full -> "full"
      sdkInt >= 34 && READ_MEDIA_VISUAL_USER_SELECTED in granted -> "limited"
      requestedBefore -> "denied"
      else -> "notDetermined"
    }
  }

  fun canReadLocation(granted: Set<String>): Boolean = ACCESS_MEDIA_LOCATION in granted
}
