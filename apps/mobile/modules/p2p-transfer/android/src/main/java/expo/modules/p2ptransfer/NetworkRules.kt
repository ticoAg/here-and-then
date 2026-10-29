package expo.modules.p2ptransfer

/** The platform-free decisions around the hotspot, the Wi-Fi join and the permissions. */
object NetworkRules {
  /** An address on a network interface, as `NetworkInterface` reports it. */
  data class Candidate(val interfaceName: String, val address: String)

  private val NOT_WIFI = Regex("^(lo|rmnet.*|ccmni.*|v4-.*|tun.*|ppp.*|dummy.*|rev_rmnet.*|usb.*|rndis.*|bt-pan.*|p2p.*|docker.*|veth.*|tailscale.*|wg.*)$")
  private val LOOKS_LIKE_AP = Regex("^(ap\\d*|swlan\\d*|softap\\d*|wlan[1-9]\\d*)$")

  /**
   * The address the local-only hotspot listens on: a private IPv4 on a Wi-Fi-looking interface that
   * is not the one the phone uses as a Wi-Fi client (`clientInterface`), preferring AP-looking
   * names and the gateway-style `.1` host. Null when nothing fits (the caller falls back to
   * `192.168.43.1`).
   */
  fun pickHotspotHost(candidates: List<Candidate>, clientInterface: String?): String? {
    val usable = candidates.filter {
      P2p.isPrivateIPv4(it.address) && !NOT_WIFI.matches(it.interfaceName) && it.interfaceName != clientInterface
    }
    if (usable.isEmpty()) return null
    return usable.minWithOrNull(
      compareBy<Candidate>(
        { if (LOOKS_LIKE_AP.matches(it.interfaceName)) 0 else 1 },
        { if (it.address.endsWith(".1")) 0 else 1 },
      ),
    )?.address
  }

  const val FALLBACK_HOTSPOT_HOST = "192.168.43.1"

  /** `WifiManager.LocalOnlyHotspotCallback.ERROR_*` to a P2P error code. */
  fun hotspotFailure(reason: Int): P2pError = when (reason) {
    1 -> P2pError("hotspot_failed", "No channel available for the hotspot (ERROR_NO_CHANNEL)")
    3 -> P2pError("hotspot_failed", "The phone is in a mode that excludes a local-only hotspot, for example tethering (ERROR_INCOMPATIBLE_MODE)")
    4 -> P2pError("hotspot_failed", "Tethering is disallowed on this phone (ERROR_TETHERING_DISALLOWED)")
    else -> P2pError("hotspot_failed", "The hotspot could not start (ERROR_GENERIC)")
  }

  /**
   * `onUnavailable` of a `WifiNetworkSpecifier` request does not say why. An answer long before the
   * timeout means the user declined the system dialog; one at the timeout means no association.
   */
  fun wifiJoinFailure(elapsedMs: Long, timeoutMs: Long): P2pError =
    if (elapsedMs < timeoutMs - 3_000) {
      P2pError("wifi_join_denied", "The connection to the sender's hotspot was declined")
    } else {
      P2pError("wifi_join_failed", "Could not connect to the sender's hotspot")
    }

  const val NEARBY_WIFI_DEVICES = "android.permission.NEARBY_WIFI_DEVICES"
  const val ACCESS_FINE_LOCATION = "android.permission.ACCESS_FINE_LOCATION"
  const val ACCESS_COARSE_LOCATION = "android.permission.ACCESS_COARSE_LOCATION"

  /** The runtime permission the hotspot calls need on this API level (docs/tech-stack.md 7.5, decision 7). */
  fun requiredPermission(apiLevel: Int): String = if (apiLevel >= 33) NEARBY_WIFI_DEVICES else ACCESS_FINE_LOCATION

  /**
   * The permissions the system prompt is shown for on a network path. The LAN path (both phones on
   * one Wi-Fi network: the session code, or a QR with mode `l`) needs none; only the hotspot path
   * does: starting a local-only hotspot, and joining one. Before Android 13 that is the location
   * permission, and the coarse one is asked for with the fine one.
   */
  fun permissionsToAsk(apiLevel: Int, path: String): List<String> = when {
    path == "lan" -> emptyList()
    apiLevel >= 33 -> listOf(NEARBY_WIFI_DEVICES)
    else -> listOf(ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION)
  }

  /** What the calls themselves need on a network path (coarse location alone does not start a hotspot). */
  fun permissionsRequired(apiLevel: Int, path: String): List<String> =
    if (path == "lan") emptyList() else listOf(requiredPermission(apiLevel))

  /** The contract's name for a permission (`P2pPermission`). */
  fun permissionName(permission: String): String = when (permission) {
    NEARBY_WIFI_DEVICES -> "nearbyWifiDevices"
    ACCESS_COARSE_LOCATION -> "coarseLocation"
    else -> "fineLocation"
  }
}
