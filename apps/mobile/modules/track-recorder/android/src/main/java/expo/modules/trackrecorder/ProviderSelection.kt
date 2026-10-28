package expo.modules.trackrecorder

/**
 * Which `LocationManager` providers to listen to. No Google Play services are involved: the
 * framework's own providers only.
 *
 * Normal: the platform's fused provider on API 31+ when the device has one, else GPS, else the
 * network provider. One provider keeps the battery cost down and avoids a coarse network fix
 * pre-empting a better GPS fix inside the same interval.
 * Escalated (the chosen provider delivered nothing for a while, or refused the permission): every
 * provider the device has, because a silent provider is worse than a noisy track.
 */
object ProviderSelection {
  const val FUSED = "fused" // LocationManager.FUSED_PROVIDER (API 31)
  const val GPS = "gps"
  const val NETWORK = "network"

  /** `enabled` is `LocationManager.getProviders(true)`: the providers that can deliver right now. */
  fun plan(sdkInt: Int, enabled: Set<String>, escalated: Boolean): List<String> {
    val fusedUsable = sdkInt >= 31 && FUSED in enabled
    if (escalated) {
      return listOfNotNull(
        FUSED.takeIf { fusedUsable },
        GPS.takeIf { GPS in enabled },
        NETWORK.takeIf { NETWORK in enabled },
      )
    }
    return when {
      fusedUsable -> listOf(FUSED)
      GPS in enabled -> listOf(GPS)
      NETWORK in enabled -> listOf(NETWORK)
      else -> emptyList()
    }
  }
}
