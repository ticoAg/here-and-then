import { requireOptionalNativeModule } from 'expo';

import { appConfig } from '../app-config';
import type {
  CurrentPositionOptions,
  LocationFix,
  LocationPermission,
  LocationProvider,
} from './types';

// expo-location's `next` API. Unlike the classic API (Google fused client only), it falls back to
// the Android framework LocationManager when Google Play services are missing or out of date, which
// is what phones without Google services need (docs/tech-stack.md 3.5). Its JS requires the native
// module when imported, so the import is lazy and guarded by an optional lookup.
type ExpoLocationNext = typeof import('expo-location/next');

let loaded: ExpoLocationNext | null | undefined;

function expoLocation(): ExpoLocationNext | null {
  if (loaded !== undefined) return loaded;
  loaded = null;
  if (requireOptionalNativeModule('LocationModuleNext') != null) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('expo-location/next') as ExpoLocationNext;
      if (appConfig.features.locationFrameworkOnly) {
        mod.Location.setLocationProvider(mod.LocationProvider.Android());
      }
      loaded = mod;
    } catch {
      loaded = null;
    }
  }
  return loaded;
}

const DENIED: LocationPermission = { state: 'denied', canAskAgain: false, approximate: false };

function toPermission(
  mod: ExpoLocationNext,
  r: { granted: boolean; canAskAgain: boolean; status: string; accuracy?: string },
): LocationPermission {
  const state = r.granted ? 'granted' : r.status === 'undetermined' ? 'undetermined' : 'denied';
  return {
    state,
    canAskAgain: r.canAskAgain,
    approximate: r.granted && r.accuracy === mod.LocationAccuracy.REDUCED,
  };
}

export const locationProvider: LocationProvider = {
  isSupported: () => expoLocation() !== null,

  async getPermission() {
    const mod = expoLocation();
    if (!mod) return DENIED;
    return toPermission(mod, await mod.Location.getForegroundPermissions());
  },

  async requestPermission() {
    const mod = expoLocation();
    if (!mod) return DENIED;
    return toPermission(mod, await mod.Location.requestForegroundPermissions());
  },

  async hasServicesEnabled() {
    const mod = expoLocation();
    return mod ? mod.Location.hasLocationServicesEnabled() : false;
  },

  async getCurrentPosition(options: CurrentPositionOptions = {}): Promise<LocationFix | null> {
    const mod = expoLocation();
    if (!mod) return null;
    try {
      const p = await mod.Location.getPosition({
        maxCachedAge: (options.maxAgeMs ?? 30_000) / 1000,
        timeout: (options.timeoutMs ?? 10_000) / 1000,
      });
      if (!p) return null;
      return {
        lat: p.coordinates.latitude,
        lng: p.coordinates.longitude,
        accuracyM: p.horizontalAccuracy,
        altitudeM: p.altitude,
        timestamp: p.timestamp,
        mocked: p.mocked,
      };
    } catch {
      return null;
    }
  },
};
