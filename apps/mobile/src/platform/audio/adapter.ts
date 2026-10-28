import { pcm16Level, pushLevel } from '@hereandthen/core';
import {
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioStream,
  type AudioStreamBuffer,
} from 'expo-audio';
import { useCallback, useEffect, useRef, useState } from 'react';

import type {
  AudioPlayback,
  RecorderStart,
  RecorderState,
  VoiceRecorder,
  VoiceRecorderOptions,
} from './types';

/** What whisper.cpp expects. Android's AudioRecord always supports 16 kHz mono. */
const SAMPLE_RATE = 16_000;
const DEFAULT_LEVELS = 28;
const DEFAULT_MAX_MS = 10 * 60_000;

/**
 * Records 16 kHz mono PCM WAV with expo-audio's audio stream. The stream also delivers the
 * buffers, so the level bars and the clock come from the audio itself. Stopping closes the file;
 * `start` on the same file appends (expo-audio's file writer keeps existing data), which is how
 * "stop, then continue" works. The microphone is released between segments.
 */
export function useVoiceRecorder(options: VoiceRecorderOptions = {}): VoiceRecorder {
  const levelCount = options.levelCount ?? DEFAULT_LEVELS;
  const maxDurationMs = options.maxDurationMs ?? DEFAULT_MAX_MS;

  const [state, setState] = useState<RecorderState>('idle');
  const [durationMs, setDurationMs] = useState(0);
  const [levels, setLevels] = useState<readonly number[]>([]);
  const [permissionBlocked, setPermissionBlocked] = useState(false);

  // Length of the audio already in the file, plus what the current segment has delivered.
  const doneMs = useRef(0);
  const segmentMs = useRef(0);
  const recording = useRef(false);
  const stopping = useRef<Promise<number | null> | null>(null);

  const onBuffer = useCallback(
    (buffer: AudioStreamBuffer) => {
      if (!recording.current) return;
      const samples = new Int16Array(buffer.data);
      const frames = samples.length / Math.max(1, buffer.channels);
      segmentMs.current += (frames / buffer.sampleRate) * 1000;
      setDurationMs(doneMs.current + segmentMs.current);
      setLevels((prev) => pushLevel(prev, pcm16Level(samples), levelCount));
    },
    [levelCount],
  );

  const { stream } = useAudioStream({
    sampleRate: SAMPLE_RATE,
    channels: 1,
    encoding: 'int16',
    onBuffer,
  });

  const stop = useCallback((): Promise<number | null> => {
    if (stopping.current) return stopping.current;
    if (!recording.current) return Promise.resolve(null);
    recording.current = false;
    const task = (async () => {
      let total = doneMs.current + segmentMs.current;
      try {
        const result = await stream.stopFileRecordingAsync();
        total = Math.round(result.duration * 1000);
      } catch {
        // The file may already have been finalized (the stream stops it with itself).
      }
      try {
        stream.stop();
      } catch {
        // Already stopped.
      }
      doneMs.current = total;
      segmentMs.current = 0;
      setDurationMs(total);
      setLevels([]);
      setState('stopped');
      return total;
    })().finally(() => {
      stopping.current = null;
    });
    stopping.current = task;
    return task;
  }, [stream]);

  const start = useCallback(
    async (uri: string): Promise<RecorderStart> => {
      if (recording.current) return 'ok';
      try {
        const permission = await requestRecordingPermissionsAsync();
        setPermissionBlocked(!permission.granted && !permission.canAskAgain);
        if (!permission.granted) return 'denied';
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        segmentMs.current = 0;
        recording.current = true;
        await stream.start();
        await stream.startFileRecordingAsync({ uri, format: 'wav' });
        setState('recording');
        return 'ok';
      } catch {
        recording.current = false;
        try {
          stream.stop();
        } catch {
          // Nothing was started.
        }
        return 'error';
      }
    },
    [stream],
  );

  const reset = useCallback(() => {
    recording.current = false;
    try {
      stream.stop();
    } catch {
      // Not running.
    }
    doneMs.current = 0;
    segmentMs.current = 0;
    setDurationMs(0);
    setLevels([]);
    setState('idle');
  }, [stream]);

  // A recording that reaches the limit stops by itself.
  useEffect(() => {
    if (state === 'recording' && durationMs >= maxDurationMs) void stop();
  }, [state, durationMs, maxDurationMs, stop]);

  // Leaving the screen releases the microphone.
  useEffect(
    () => () => {
      recording.current = false;
      try {
        stream.stop();
      } catch {
        // Already released.
      }
    },
    [stream],
  );

  return { state, durationMs, levels, permissionBlocked, start, stop, reset };
}

/** Playback of one local audio file, with position and duration in milliseconds. */
export function useAudioPlayback(uri: string | null): AudioPlayback {
  const player = useAudioPlayer(uri ? { uri } : null, { updateInterval: 200 });
  const status = useAudioPlayerStatus(player);

  const durationMs = Math.round((status.duration || 0) * 1000);
  const positionMs = Math.round((status.currentTime || 0) * 1000);

  const toggle = useCallback(() => {
    if (!uri) return;
    if (player.playing) {
      player.pause();
      return;
    }
    const atEnd = durationMs > 0 && positionMs >= durationMs - 150;
    if (atEnd) void player.seekTo(0).then(() => player.play());
    else player.play();
  }, [player, uri, durationMs, positionMs]);

  const stop = useCallback(() => {
    if (!uri) return;
    player.pause();
    void player.seekTo(0);
  }, [player, uri]);

  // Leaving the screen stops the sound.
  useEffect(
    () => () => {
      try {
        player.pause();
      } catch {
        // Already released.
      }
    },
    [player],
  );

  return {
    ready: !!uri && status.isLoaded,
    playing: status.playing,
    positionMs,
    durationMs,
    toggle,
    stop,
  };
}
