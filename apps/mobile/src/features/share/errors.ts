import type { P2pErrorCode } from '@/platform/p2p';
import { P2pError, toP2pError } from '@/platform/p2p';

// How the share screens talk about a `P2pErrorCode`. Every code has a text `errors.<code>` in the
// `share` namespace; this file says which way out the screen offers.

/** The code of whatever a transport call rejected with. */
export function codeOf(error: unknown): P2pErrorCode {
  return error instanceof P2pError ? error.code : toP2pError(error).code;
}

/** The text key of an error code. */
export const errorKey = (code: P2pErrorCode) => `errors.${code}` as const;

/** Only the system settings can fix it: the screen offers 去设置. */
export function needsSettings(code: P2pErrorCode): boolean {
  return code === 'permission_denied';
}

/**
 * Trying again can help without the other person doing anything. Codes not listed need a new
 * session, a new scan, or the other side to act.
 */
export function canRetry(code: P2pErrorCode): boolean {
  switch (code) {
    case 'hotspot_failed':
    case 'wifi_join_failed':
    case 'peer_not_found':
    case 'network_lost':
    case 'timeout':
    case 'busy':
    case 'not_ready':
    case 'decrypt_failed':
    case 'hash_mismatch':
    case 'internal':
      return true;
    default:
      return false;
  }
}

/** The session is over for good; the receiver must ask for a new QR code. */
export function sessionGone(code: P2pErrorCode): boolean {
  return code === 'session_ended' || code === 'session_expired' || code === 'unauthorized';
}
