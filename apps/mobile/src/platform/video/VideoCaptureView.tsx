import { Camera, CameraView } from 'expo-camera';
import { forwardRef, useImperativeHandle, useRef } from 'react';

import type {
  VideoCaptureHandle,
  VideoCapturePermission,
  VideoCaptureViewProps,
} from './types';

/** Asks for the camera and the microphone (video has sound). */
export async function requestVideoCapturePermission(): Promise<VideoCapturePermission> {
  const camera = await Camera.requestCameraPermissionsAsync();
  const microphone = await Camera.requestMicrophonePermissionsAsync();
  if (camera.granted && microphone.granted) return 'granted';
  const canAskAgain = (camera.granted || camera.canAskAgain) && (microphone.granted || microphone.canAskAgain);
  return canAskAgain ? 'denied' : 'blocked';
}

/** Camera preview that records video. The caller shows it only with the permissions granted. */
export const VideoCaptureView = forwardRef<VideoCaptureHandle, VideoCaptureViewProps>(
  function VideoCaptureView({ style, facing = 'back', onReady, onError }, ref) {
    const camera = useRef<CameraView>(null);

    useImperativeHandle(ref, () => ({
      async record({ maxDurationS }) {
        const result = await camera.current?.recordAsync({ maxDuration: maxDurationS });
        return result?.uri ?? null;
      },
      stop() {
        camera.current?.stopRecording();
      },
    }));

    return (
      <CameraView
        ref={camera}
        style={style}
        facing={facing}
        mode="video"
        mute={false}
        onCameraReady={onReady}
        onMountError={(e) => onError?.(e.message)}
      />
    );
  },
);
