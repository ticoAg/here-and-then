// Contract of the QR scanner (docs/tech-stack.md 5 and 7.5): a camera preview that reports the
// text of the QR codes it sees. It is expo-camera's `CameraView` with its bundled ML Kit (no
// Google Play services); features use the component and the permission functions of this folder.

import type { StyleProp, ViewStyle } from 'react-native';

export type QrCameraPermission =
  /** Not asked yet. */
  | 'undetermined'
  | 'granted'
  /** Refused, the system dialog can be shown again. */
  | 'denied'
  /** Refused for good: only the system settings can change it. */
  | 'blocked';

export type QrScannerViewProps = {
  style?: StyleProp<ViewStyle>;
  /** Report codes. False pauses reporting while the preview stays on (a join is in progress). */
  active: boolean;
  /** A QR code was seen. Called again for the same code while `active`; the caller deduplicates. */
  onScan: (text: string) => void;
  /** The camera could not start. */
  onError?: (message: string) => void;
};
