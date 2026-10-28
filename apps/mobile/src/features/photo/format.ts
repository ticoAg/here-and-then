import { localParts } from '@hereandthen/core';

/** The device's current UTC offset in minutes east, for photos that record no offset. */
export function deviceOffsetMin(): number {
  return -new Date().getTimezoneOffset();
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * `2026年10月3日 周六 16:42`: the wall clock of where the photo was taken (its own offset), in
 * the UI language. The date uses `Intl` on a shifted instant read as UTC, so the device's time
 * zone never leaks in.
 */
export function formatCaptureDate(
  takenAt: number,
  takenOffsetMin: number | null,
  language: string,
): string {
  const parts = localParts(takenAt, takenOffsetMin, { fallbackOffsetMin: deviceOffsetMin() });
  const shifted = new Date(takenAt + parts.offsetMin * 60_000);
  let date: string;
  try {
    date = shifted.toLocaleDateString(language, {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'short',
    });
  } catch {
    date = `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
  }
  return `${date} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

/** `Apple iPhone 15 Pro`; the model often repeats the make (`Sony` + `Sony ILCE-7M4`). Null when both are missing. */
export function deviceName(make: string | null, model: string | null): string | null {
  const mk = make?.trim() ?? '';
  const md = model?.trim() ?? '';
  if (!mk && !md) return null;
  if (!mk) return md;
  if (!md) return mk;
  return md.toLowerCase().startsWith(mk.toLowerCase()) ? md : `${mk} ${md}`;
}

/** `6.86 mm`. Null when the focal length is missing or not positive. */
export function focalLengthText(mm: number | null): string | null {
  if (mm == null || !Number.isFinite(mm) || mm <= 0) return null;
  return `${Math.round(mm * 100) / 100} mm`;
}

/** The EXIF orientation as 1 to 8, or null when absent or out of range. */
export function validOrientation(value: number | null): number | null {
  return value != null && Number.isInteger(value) && value >= 1 && value <= 8 ? value : null;
}
