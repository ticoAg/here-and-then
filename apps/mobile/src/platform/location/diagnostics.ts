import { requireOptionalNativeModule } from 'expo';

import { appConfig } from '../app-config';
import type { LocationFix } from './types';

// Diagnostics for the S7 spike (docs/tech-stack.md 9): does a position come back through Google
// Play services, through the Android framework LocationManager alone, and through the default
// chain (Play services, then framework)? A phone without Google services should fail the first
// and pass the other two. Not used by any feature; the S7 screen runs it.

export type LocationProbeProvider = 'default' | 'gms' | 'framework';

export type LocationProbe = {
  provider: LocationProbeProvider;
  /** A fix arrived. */
  ok: boolean;
  fix: LocationFix | null;
  /** Milliseconds from the request to the answer or the failure. */
  ms: number;
  /** The failure message when the provider threw (for `gms`: Play services missing or too old). */
  error: string | null;
};

export interface LocationDiagnostics {
  /** False when the native module is not part of this build. */
  isSupported(): boolean;
  /** Name of the provider chain currently selected, such as `Fallback: GMS -> Android`. */
  selectedProviderName(): string | null;
  /**
   * Requests one fresh position through one specific provider, then restores the app's normal
   * provider. Needs the location permission (the caller asks for it first).
   */
  probe(provider: LocationProbeProvider, timeoutMs: number): Promise<LocationProbe>;
}

type Next = typeof import('expo-location/next');

let loaded: Next | null | undefined;

function load(): Next | null {
  if (loaded !== undefined) return loaded;
  loaded = null;
  if (requireOptionalNativeModule('LocationModuleNext') != null) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      loaded = require('expo-location/next') as Next;
    } catch {
      loaded = null;
    }
  }
  return loaded;
}

/** The provider the app runs with outside of a probe (see `adapter.ts`). */
function restore(mod: Next) {
  mod.Location.setLocationProvider(
    appConfig.features.locationFrameworkOnly
      ? mod.LocationProvider.Android()
      : mod.LocationProvider.Fallback([mod.LocationProvider.Gms(), mod.LocationProvider.Android()]),
  );
}

export const locationDiagnostics: LocationDiagnostics = {
  isSupported: () => load() !== null,

  selectedProviderName() {
    const mod = load();
    if (!mod) return null;
    try {
      return mod.Location.getSelectedLocationProviderName();
    } catch {
      return null;
    }
  },

  async probe(provider, timeoutMs): Promise<LocationProbe> {
    const mod = load();
    const started = Date.now();
    if (!mod) {
      return { provider, ok: false, fix: null, ms: 0, error: 'Location module not available' };
    }
    try {
      if (provider === 'gms') mod.Location.setLocationProvider(mod.LocationProvider.Gms());
      else if (provider === 'framework') {
        mod.Location.setLocationProvider(mod.LocationProvider.Android());
      } else {
        mod.Location.setLocationProvider(
          mod.LocationProvider.Fallback([
            mod.LocationProvider.Gms(),
            mod.LocationProvider.Android(),
          ]),
        );
      }
      const p = await mod.Location.getPosition({ maxCachedAge: 0, timeout: timeoutMs / 1000 });
      const fix: LocationFix | null = p
        ? {
            lat: p.coordinates.latitude,
            lng: p.coordinates.longitude,
            accuracyM: p.horizontalAccuracy,
            altitudeM: p.altitude,
            timestamp: p.timestamp,
            mocked: p.mocked,
          }
        : null;
      return {
        provider,
        ok: fix !== null,
        fix,
        ms: Date.now() - started,
        error: fix ? null : 'No fix within the timeout',
      };
    } catch (e) {
      return {
        provider,
        ok: false,
        fix: null,
        ms: Date.now() - started,
        error: e instanceof Error ? e.message : String(e),
      };
    } finally {
      try {
        restore(mod);
      } catch {
        // The probe result is what matters.
      }
    }
  },
};
