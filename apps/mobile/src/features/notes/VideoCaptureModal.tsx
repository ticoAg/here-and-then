import Ionicons from '@expo/vector-icons/Ionicons';
import { formatClock } from '@hereandthen/core';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  requestVideoCapturePermission,
  VideoCaptureView,
  type VideoCaptureHandle,
  type VideoCapturePermission,
} from '@/platform/video';
import { MonoText } from '@/ui/MonoText';
import { colors } from '@/ui/theme';

/** The longest clip the camera records. */
export const MAX_VIDEO_SECONDS = 300;

/**
 * Full-screen camera for a video note. `onRecorded` gets the file in the app cache; `onClose`
 * is called when the user leaves without a recording. Asks for the camera and the microphone first.
 */
export function VideoCaptureModal({
  visible,
  onRecorded,
  onClose,
}: {
  visible: boolean;
  onRecorded: (cacheUri: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('notes');
  const insets = useSafeAreaInsets();
  const camera = useRef<VideoCaptureHandle>(null);
  const [permission, setPermission] = useState<VideoCapturePermission | 'asking'>('asking');
  const [ready, setReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    // Opening the camera starts a new permission round: the state is reset with it.
    /* eslint-disable react-hooks/set-state-in-effect */
    setPermission('asking');
    setReady(false);
    setError(null);
    /* eslint-enable react-hooks/set-state-in-effect */
    let alive = true;
    void requestVideoCapturePermission().then((result) => alive && setPermission(result));
    return () => {
      alive = false;
    };
  }, [visible]);

  useEffect(() => {
    if (!recording) return;
    const started = Date.now();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setElapsedMs(0);
    const timer = setInterval(() => setElapsedMs(Date.now() - started), 250);
    return () => clearInterval(timer);
  }, [recording]);

  const toggle = async () => {
    if (recording) {
      camera.current?.stop();
      return;
    }
    if (!ready || !camera.current) return;
    setRecording(true);
    try {
      const uri = await camera.current.record({ maxDurationS: MAX_VIDEO_SECONDS });
      setRecording(false);
      if (uri) onRecorded(uri);
      else onClose();
    } catch (e) {
      setRecording(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const close = () => {
    if (recording) camera.current?.stop();
    else onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close} statusBarTranslucent>
      <View style={styles.screen}>
        {permission === 'granted' ? (
          <VideoCaptureView
            ref={camera}
            style={StyleSheet.absoluteFill}
            onReady={() => setReady(true)}
            onError={setError}
          />
        ) : null}

        <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('common:cancel')}
            onPress={close}
            style={styles.close}
          >
            <Ionicons name="close" size={22} color={colors.onInk} />
          </Pressable>
          {recording ? (
            <View style={styles.rec}>
              <View style={styles.recDot} />
              <MonoText style={styles.recTime}>{formatClock(elapsedMs)}</MonoText>
            </View>
          ) : null}
        </View>

        {permission === 'denied' || permission === 'blocked' || error ? (
          <View style={styles.message}>
            <Text style={styles.messageText}>{error ?? t('video.permissionDenied')}</Text>
            {permission === 'blocked' ? (
              <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()}>
                <Text style={styles.messageLink}>{t('common:openSettings')}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <View style={[styles.bottom, { paddingBottom: insets.bottom + 24 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={recording ? t('video.stopRecording') : t('video.startRecording')}
            disabled={permission !== 'granted' || (!ready && !recording)}
            onPress={() => void toggle()}
            style={[styles.shutter, !ready && !recording && styles.shutterDisabled]}
          >
            <View style={recording ? styles.shutterStop : styles.shutterDot} />
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000000' },
  top: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  close: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(19, 23, 20, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rec: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(19, 23, 20, 0.55)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#EF4444' },
  recTime: { color: colors.onInk, fontSize: 14 },
  message: {
    position: 'absolute',
    left: 24,
    right: 24,
    top: '40%',
    alignItems: 'center',
    gap: 12,
  },
  messageText: { color: colors.onInk, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  messageLink: { color: '#FB923C', fontSize: 15, fontWeight: '700' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center' },
  shutter: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: colors.onInk,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterDisabled: { opacity: 0.4 },
  shutterDot: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#EF4444' },
  shutterStop: { width: 30, height: 30, borderRadius: 6, backgroundColor: '#EF4444' },
});
