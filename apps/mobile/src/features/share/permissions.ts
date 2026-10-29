import { Alert, Linking } from 'react-native';

import type { P2pMode, P2pPermission, P2pRole } from '@/platform/p2p';

import { transport } from './transport';

export type PermissionOutcome =
  | 'granted'
  /** Refused now; the system prompt can be shown again. */
  | 'denied'
  /** Refused for good: only the system settings can change it. */
  | 'blocked'
  /** The user declined the explanation, so the system prompt was not shown. */
  | 'declined';

/**
 * Makes sure the runtime permissions of a role on a network path are granted (nearby Wi-Fi
 * devices, or location on Android 12 and below, and only for the `hotspot` path; the `lan` path
 * needs none; the camera for scanning is asked by the scanner). A permission that is missing is
 * explained first (`explain` shows the reason and resolves to whether to go on), and only then
 * is the system prompt shown. The sender passes `hotspot`: it tries the hotspot first.
 */
export async function ensureP2pPermissions(
  role: P2pRole,
  path: P2pMode,
  explain: (missing: P2pPermission[]) => Promise<boolean>,
): Promise<PermissionOutcome> {
  const p2p = transport();
  const status = await p2p.permissionStatus(role, path);
  if (status.granted) return 'granted';
  if (!status.canAskAgain && status.missing.length > 0) return 'blocked';
  if (!(await explain(status.missing))) return 'declined';
  const after = await p2p.requestPermissions(role, path);
  if (after.granted) return 'granted';
  return after.canAskAgain ? 'denied' : 'blocked';
}

/** An alert with a reason, resolving to whether the user chose to go on. */
export function confirmDialog(args: {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive?: boolean;
}): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      args.title,
      args.message,
      [
        { text: args.cancelLabel, style: 'cancel', onPress: () => resolve(false) },
        {
          text: args.confirmLabel,
          style: args.destructive ? 'destructive' : 'default',
          onPress: () => resolve(true),
        },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/** Opens this app's page in the system settings. */
export function openAppSettings(): void {
  void Linking.openSettings();
}
