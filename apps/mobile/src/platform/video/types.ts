// Contract of the Video capability (docs/tech-stack.md 3.3): playing a local video, recording one
// with the camera, and making a still thumbnail of it. Playback is expo-video and recording is
// expo-camera; features use the components and functions of this folder only.

import type { StyleProp, ViewStyle } from 'react-native';

export type VideoPlayerViewProps = {
  /** `file://` URI of the video. */
  uri: string;
  style?: StyleProp<ViewStyle>;
  /** Start playing as soon as the view is shown. Default true. */
  autoPlay?: boolean;
};

export type VideoCapturePermission =
  | 'granted'
  /** Refused, the system dialog can be shown again. */
  | 'denied'
  /** Refused for good: only the system settings can change it. */
  | 'blocked';

export type VideoCaptureHandle = {
  /**
   * Records until `stop` is called or `maxDurationS` is reached. Resolves to the file in the app
   * cache (`file://` URI), or null when nothing was recorded. Call it after `onReady`.
   */
  record(options: { maxDurationS: number }): Promise<string | null>;
  /** Ends the recording in progress; the pending `record` then resolves. */
  stop(): void;
};

export type VideoCaptureViewProps = {
  style?: StyleProp<ViewStyle>;
  /** Which camera to use. Default `back`. */
  facing?: 'back' | 'front';
  /** The camera is ready to record. */
  onReady?: () => void;
  /** The camera could not start. */
  onError?: (message: string) => void;
};

export type VideoThumbnail = {
  /** `file://` URI of a JPEG in the app cache. */
  uri: string;
  /** Length of the video, when the player reports it. */
  durationMs: number | null;
};
