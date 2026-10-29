// Rules for the account forms. Pure, so the app validates the same way the Worker does.

/** Digits in the email one-time code (Better Auth `emailOTP` `otpLength`). */
export const OTP_LENGTH = 6;
/** Seconds an emailed code stays valid (Better Auth `emailOTP` `expiresIn`). */
export const OTP_EXPIRES_IN_SECONDS = 600;

export const DISPLAY_NAME_MAX_LENGTH = 40;

/** Lower-cases and trims; the address is the account's identity, so it is compared in this form. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * A plausible address: one `@`, a local part, and a dotted domain without spaces. Deliberately
 * loose; the one-time code is what proves the address works.
 */
export function isValidEmail(email: string): boolean {
  const e = email.trim();
  if (e.length > 254) return false;
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(e);
}

/**
 * Invite codes are typed by hand from a message: upper-case, and whitespace, dashes and
 * underscores do not matter (`ab12 cd-34` is `AB12CD34`). Returns the form stored in `invite_codes`.
 */
export function normalizeInviteCode(code: string): string {
  return code.replace(/[\s\-_]+/g, '').toUpperCase();
}

/** A code the user typed can be sent for checking: non-empty after normalizing, and not absurdly long. */
export function isPlausibleInviteCode(code: string): boolean {
  const n = normalizeInviteCode(code);
  return n.length >= 4 && n.length <= 64 && /^[A-Z0-9]+$/.test(n);
}

/** The code typed from the email: exactly `OTP_LENGTH` digits once spaces are removed. */
export function normalizeOtp(code: string): string {
  return code.replace(/\s+/g, '');
}

export function isValidOtp(code: string): boolean {
  return new RegExp(`^\\d{${OTP_LENGTH}}$`).test(normalizeOtp(code));
}

/** A display name (拍摄者): trimmed, and between 1 and `DISPLAY_NAME_MAX_LENGTH` characters. */
export function normalizeDisplayName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

export function isValidDisplayName(name: string): boolean {
  const n = normalizeDisplayName(name);
  return n.length >= 1 && [...n].length <= DISPLAY_NAME_MAX_LENGTH;
}
