import { Camera, CameraView } from 'expo-camera';

import type { QrCameraPermission, QrScannerViewProps } from './types';

function toPermission(result: {
  granted: boolean;
  canAskAgain: boolean;
  status: string;
}): QrCameraPermission {
  if (result.granted) return 'granted';
  if (result.status === 'undetermined') return 'undetermined';
  return result.canAskAgain ? 'denied' : 'blocked';
}

/** The camera permission as it is now, without asking. */
export async function getQrCameraPermission(): Promise<QrCameraPermission> {
  return toPermission(await Camera.getCameraPermissionsAsync());
}

/** Shows the system camera prompt (if it can still be shown) and returns the result. */
export async function requestQrCameraPermission(): Promise<QrCameraPermission> {
  return toPermission(await Camera.requestCameraPermissionsAsync());
}

const QR_ONLY = { barcodeTypes: ['qr' as const] };

/** Camera preview that reads QR codes. Show it only with the camera permission granted. */
export function QrScannerView({ style, active, onScan, onError }: QrScannerViewProps) {
  return (
    <CameraView
      style={style}
      facing="back"
      barcodeScannerSettings={QR_ONLY}
      onBarcodeScanned={active ? (result) => onScan(result.data) : undefined}
      onMountError={(e) => onError?.(e.message)}
    />
  );
}
