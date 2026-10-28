package expo.modules.trackrecorder

import java.util.Locale

object BatteryLogic {
  // BatteryManager.BATTERY_STATUS_CHARGING and BATTERY_STATUS_FULL (full means plugged in).
  private const val STATUS_CHARGING = 2
  private const val STATUS_FULL = 5

  /** Charge as a fraction in [0, 1] from the `ACTION_BATTERY_CHANGED` extras, or null when they are unusable. */
  fun fraction(level: Int, scale: Int): Double? {
    if (level < 0 || scale <= 0 || level > scale) return null
    return level.toDouble() / scale
  }

  fun isCharging(status: Int): Boolean = status == STATUS_CHARGING || status == STATUS_FULL

  /** `Build.MANUFACTURER` as a lowercase token for brand-specific help, or null when unknown. */
  fun manufacturerKey(raw: String?): String? {
    val value = raw?.trim()?.lowercase(Locale.ROOT)
    return if (value.isNullOrEmpty() || value == "unknown") null else value
  }
}
