import { i18n } from '@/i18n';
import { locationProvider } from '@/platform/location';
import { trackRecorder, type TrackRecorderStartOptions } from '@/platform/track-recorder';

export type StartRecordingResult =
  | {
      ok: true;
      /** False: recording runs, but its notification is hidden. Tell the user. */
      notificationsAllowed: boolean;
      /** False: the system location switch is off. Recording starts once it is switched on. */
      locationServicesOn: boolean;
    }
  | { ok: false; reason: 'unsupported' | 'locationDenied' | 'failed'; error?: unknown };

/** Translated texts of the persistent notification. */
export function notificationTexts() {
  return {
    notificationTitle: i18n.t('track:notification.title'),
    notificationText: i18n.t('track:notification.text'),
  };
}

/**
 * Starts route recording for a trip, with everything the user must be asked first: the
 * foreground location permission and, on Android 13+, the notification permission. Call it from
 * the foreground on the user's action (starting travel mode, or turning recording on). Never
 * asks for background location.
 *
 * `options` override the defaults of the module (10 s, 10 m).
 */
export async function startTripRecording(
  tripId: string,
  options: Partial<TrackRecorderStartOptions> = {},
): Promise<StartRecordingResult> {
  if (!trackRecorder.isSupported()) return { ok: false, reason: 'unsupported' };
  try {
    let permission = await locationProvider.getPermission();
    if (permission.state !== 'granted') permission = await locationProvider.requestPermission();
    if (permission.state !== 'granted') return { ok: false, reason: 'locationDenied' };

    const notificationsAllowed = await trackRecorder.requestNotificationPermission();
    const locationServicesOn = await locationProvider.hasServicesEnabled();
    await trackRecorder.start(tripId, { ...notificationTexts(), ...options });
    return { ok: true, notificationsAllowed, locationServicesOn };
  } catch (error) {
    return { ok: false, reason: 'failed', error };
  }
}

/** Stops recording and removes the notification. The recorded points are kept. */
export async function stopTripRecording(): Promise<void> {
  await trackRecorder.stop();
}
