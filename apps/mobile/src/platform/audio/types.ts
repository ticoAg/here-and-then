// Contract of the Audio capability (docs/tech-stack.md 3.3): recording voice notes and playing
// them back. Both are React hooks because the underlying objects live as long as a screen.
//
// Recordings are written as 16 kHz mono 16-bit PCM WAV: whisper.cpp reads exactly that, and
// Android's MediaRecorder cannot produce it, so the recorder captures PCM itself (expo-audio's
// audio stream with file output). One file per voice note; recording again appends to it.

export type RecorderState =
  /** Nothing recorded yet. */
  | 'idle'
  | 'recording'
  /** Stopped, with audio in the file; recording again continues after it. */
  | 'stopped';

export type RecorderStart =
  | 'ok'
  /** Microphone permission refused. */
  | 'denied'
  | 'error';

export type VoiceRecorder = {
  state: RecorderState;
  /** Length of the audio in the file so far (live while recording). */
  durationMs: number;
  /** Recent input levels, 0 to 1, oldest first, at most `levelCount` values. */
  levels: readonly number[];
  /** The last `start` was refused and the system will not ask again: send the user to settings. */
  permissionBlocked: boolean;
  /**
   * Starts recording into `uri` (a `file://` URI ending in `.wav`), or continues after the audio
   * already in that file. Asks for the microphone permission when needed.
   */
  start(uri: string): Promise<RecorderStart>;
  /** Stops and finalizes the file. Resolves to the total length, or null when nothing was recording. */
  stop(): Promise<number | null>;
  /** Forgets the recording state; the caller deletes the file. */
  reset(): void;
};

export type VoiceRecorderOptions = {
  /** How many level values to keep. Default 28. */
  levelCount?: number;
  /** Stop by itself at this length. Default 10 minutes. */
  maxDurationMs?: number;
};

export type AudioPlayback = {
  /** The file has loaded and can play. */
  ready: boolean;
  playing: boolean;
  positionMs: number;
  durationMs: number;
  /** Plays, or pauses when playing; plays again from the start after the end. */
  toggle(): void;
  stop(): void;
};
