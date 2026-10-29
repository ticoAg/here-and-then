// Capability interface for configuration (docs/tech-stack.md section 5): the single place for
// network addresses and feature flags. Nothing else in the app writes a URL or reads `process.env`.

export type AppEnvironment = 'dev' | 'prod';

export interface AppConfig {
  environment: AppEnvironment;
  /**
   * Base URL of the Workers API without a trailing slash, or the empty string when no server is
   * configured. Features that need the server (remote POI search) check `features.remotePoi`.
   */
  apiBaseUrl: string;
  /**
   * Base URL the whisper.cpp speech models are downloaded from (an R2 bucket path holding
   * `ggml-<model>.bin`), without a trailing slash, or the empty string when none is configured.
   * Transcription then reports "not configured" instead of failing.
   */
  modelBaseUrl: string;
  /**
   * Origin of the public Web pages (`apps/web`) without a trailing slash, or the empty string when
   * none is configured. Share actions only offer a link when it is set.
   */
  webBaseUrl: string;
  features: {
    /** POI nearby/search through the Worker. Off without an API URL: only the local cache works. */
    remotePoi: boolean;
    /**
     * Accounts, Cloud storage, sync and the public map (M3). Off without an API URL: the app stays
     * a local app and the account and Cloud entries explain that no server is configured.
     */
    cloud: boolean;
    /** Offer "record the route" when starting a trip. */
    trackRecording: boolean;
    /** Offer voice transcription on voice notes. */
    transcription: boolean;
    /**
     * Skip Google Play services for single-fix locations and use the Android framework
     * `LocationManager` only. Off: the default chain tries Play services, then the framework.
     */
    locationFrameworkOnly: boolean;
    /**
     * Use the in-memory fake P2P transport (`platform/p2p/fake.ts`) instead of the native module,
     * so the share flows can be developed and demonstrated without two phones. Off by default;
     * set `EXPO_PUBLIC_P2P_FAKE=1` and restart Metro.
     */
    p2pFake: boolean;
  };
}

/**
 * Where `wrangler dev` listens, as seen from the Android emulator (its alias for the host
 * machine). A phone needs the host's LAN address in `EXPO_PUBLIC_API_BASE_URL` instead.
 */
const DEV_API_BASE_URL = 'http://10.0.2.2:8787';

const environment: AppEnvironment =
  process.env.EXPO_PUBLIC_APP_ENV === 'prod' ||
  (process.env.EXPO_PUBLIC_APP_ENV !== 'dev' && !__DEV__)
    ? 'prod'
    : 'dev';

const apiBaseUrl = (
  process.env.EXPO_PUBLIC_API_BASE_URL ?? (environment === 'dev' ? DEV_API_BASE_URL : '')
).replace(/\/+$/, '');

const modelBaseUrl = (process.env.EXPO_PUBLIC_MODEL_BASE_URL ?? '').replace(/\/+$/, '');

const webBaseUrl = (process.env.EXPO_PUBLIC_WEB_BASE_URL ?? '').replace(/\/+$/, '');

/**
 * Values come from the build: `EXPO_PUBLIC_APP_ENV` (`dev` | `prod`, default by `__DEV__`) and
 * `EXPO_PUBLIC_API_BASE_URL` (the deployed Worker; set it in the EAS build profile, because the
 * Workers hostnames only exist once the Cloudflare account has deployed them), and
 * `EXPO_PUBLIC_MODEL_BASE_URL` (the R2 location of the speech models; none until the bucket exists),
 * and `EXPO_PUBLIC_P2P_FAKE` (`1` swaps the P2P transport for the in-memory fake).
 */
export const appConfig: AppConfig = {
  environment,
  apiBaseUrl,
  modelBaseUrl,
  webBaseUrl,
  features: {
    remotePoi: apiBaseUrl !== '',
    cloud: apiBaseUrl !== '',
    trackRecording: true,
    transcription: true,
    locationFrameworkOnly: false,
    p2pFake: process.env.EXPO_PUBLIC_P2P_FAKE === '1',
  },
};

/** `apiBaseUrl` + `path` (which starts with `/`). Throws when no server is configured. */
export function apiUrl(path: string): string {
  if (appConfig.apiBaseUrl === '') throw new Error('No API base URL is configured.');
  return `${appConfig.apiBaseUrl}${path}`;
}

/** `webBaseUrl` + `path` (which starts with `/`), or null when no Web origin is configured. */
export function webUrl(path: string): string | null {
  return appConfig.webBaseUrl === '' ? null : `${appConfig.webBaseUrl}${path}`;
}
