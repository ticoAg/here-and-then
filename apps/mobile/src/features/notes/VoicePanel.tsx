import Ionicons from '@expo/vector-icons/Ionicons';
import { formatClock, type Language } from '@hereandthen/core';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { OutlineButton } from '@/ui/Buttons';
import { colors, radii, text } from '@/ui/theme';
import { useAudioPlayback, type VoiceRecorder } from '@/platform/audio';

import type { TranscriptionState } from './use-transcription';

const BAR_COUNT = 28;

/** The language the speech is in. `auto` lets the model detect it. */
export type SpokenLanguage = Language | 'auto';
const SPOKEN: readonly SpokenLanguage[] = ['auto', 'zh-Hans', 'ja', 'en'];

/** Level bars: the newest sound on the right, a flat line for silence. */
export function LevelBars({ levels, active }: { levels: readonly number[]; active: boolean }) {
  const padded = Array.from(
    { length: BAR_COUNT },
    (_, i) => levels[i - (BAR_COUNT - levels.length)] ?? 0,
  );
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.bars}
    >
      {padded.map((level, i) => (
        <View
          key={i}
          style={[
            styles.bar,
            {
              height: 6 + Math.round(level * 40),
              backgroundColor: active ? colors.ink : colors.border,
            },
          ]}
        />
      ))}
    </View>
  );
}

/** Play/pause with a position bar for the recording. Remount it (key) when the file changes. */
export function RecordingPlayback({ uri }: { uri: string }) {
  const { t } = useTranslation('notes');
  const playback = useAudioPlayback(uri);
  const fraction =
    playback.durationMs > 0 ? Math.min(1, playback.positionMs / playback.durationMs) : 0;
  return (
    <View style={styles.playback}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playback.playing ? t('voice.pause') : t('voice.play')}
        disabled={!playback.ready}
        onPress={playback.toggle}
        style={[styles.playButton, !playback.ready && styles.disabled]}
      >
        <Ionicons name={playback.playing ? 'pause' : 'play'} size={18} color={colors.onInk} />
      </Pressable>
      <View style={styles.track}>
        <View style={[styles.trackFill, { width: `${fraction * 100}%` }]} />
      </View>
      <MonoText style={styles.playTime}>
        {formatClock(playback.positionMs)} / {formatClock(playback.durationMs)}
      </MonoText>
    </View>
  );
}

export type VoicePanelProps = {
  recorder: VoiceRecorder;
  /** `file://` URI of the recording file. */
  fileUri: string;
  transcribe: boolean;
  onTranscribeChange: (on: boolean) => void;
  /** Whether turning transcription on can work in this build. */
  transcriptionAvailable: boolean;
  language: SpokenLanguage;
  onLanguageChange: (language: SpokenLanguage) => void;
  transcript: string;
  onTranscriptChange: (value: string) => void;
  transcription: TranscriptionState;
  /** Runs the transcription of the recording now. */
  onRunTranscription: () => void;
  onCancelTranscription: () => void;
  /** Throws away the recording. */
  onDiscard: () => void;
  onToggleRecording: () => void;
  micError: 'denied' | 'error' | null;
};

/** The 语音 tab of the new-note form: recorder, playback and the optional transcript. */
export function VoicePanel(props: VoicePanelProps) {
  const { t } = useTranslation('notes');
  const { recorder } = props;
  const recording = recorder.state === 'recording';
  const hasAudio = recorder.state === 'stopped' && recorder.durationMs > 0;
  const label = recording ? t('voice.stop') : hasAudio ? t('voice.continue') : t('voice.start');

  return (
    <View style={styles.panel}>
      <LevelBars levels={recorder.levels} active={recording} />
      <MonoText medium style={styles.clock}>
        {formatClock(recorder.durationMs)}
      </MonoText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={props.onToggleRecording}
        style={styles.recButton}
      >
        {recording ? (
          <View style={styles.stopSquare} />
        ) : (
          <Ionicons name="mic-outline" size={28} color={colors.onInk} />
        )}
      </Pressable>
      <Text style={styles.recHint}>{label}</Text>

      {props.micError ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>
            {props.micError === 'denied' || recorder.permissionBlocked
              ? t('voice.micDenied')
              : t('voice.micError')}
          </Text>
          {recorder.permissionBlocked ? (
            <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()}>
              <Text style={styles.link}>{t('common:openSettings')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {hasAudio ? (
        <>
          <RecordingPlayback key={recorder.durationMs} uri={props.fileUri} />
          <OutlineButton
            label={t('voice.discard')}
            onPress={props.onDiscard}
            style={styles.discard}
          />
        </>
      ) : null}

      <View style={styles.row}>
        <Text style={styles.rowLabel}>{t('voice.transcribe')}</Text>
        <Switch
          accessibilityLabel={t('voice.transcribe')}
          value={props.transcribe}
          disabled={!props.transcriptionAvailable}
          onValueChange={props.onTranscribeChange}
          trackColor={{ false: colors.border, true: colors.ink }}
          thumbColor={colors.card}
        />
      </View>
      {!props.transcriptionAvailable ? (
        <Text style={styles.hint}>{t('voice.transcribeUnsupported')}</Text>
      ) : null}

      {props.transcribe ? (
        <View style={styles.transcribeBlock}>
          <SpokenLanguageChips value={props.language} onChange={props.onLanguageChange} />
          <TranscriptionStatus
            state={props.transcription}
            hasAudio={hasAudio}
            onRun={props.onRunTranscription}
            onCancel={props.onCancelTranscription}
          />
          {hasAudio || props.transcript !== '' ? (
            <TextInput
              accessibilityLabel={t('voice.transcriptLabel')}
              value={props.transcript}
              onChangeText={props.onTranscriptChange}
              placeholder={t('voice.transcriptPlaceholder')}
              placeholderTextColor={colors.muted}
              multiline
              style={styles.transcript}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Which language the speech is in: automatic, 中文, 日本語 or English. */
export function SpokenLanguageChips({
  value,
  onChange,
}: {
  value: SpokenLanguage;
  onChange: (language: SpokenLanguage) => void;
}) {
  const { t } = useTranslation('notes');
  return (
    <View style={styles.languages}>
      {SPOKEN.map((lang) => (
        <Pressable
          key={lang}
          accessibilityRole="button"
          accessibilityState={{ selected: value === lang }}
          onPress={() => onChange(lang)}
          style={[styles.langChip, value === lang && styles.langChipOn]}
        >
          <Text style={[styles.langText, value === lang && styles.langTextOn]}>
            {t(`language.${lang}`)}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Progress, the error with a retry, or the button that starts the transcription. */
export function TranscriptionStatus({
  state,
  hasAudio,
  onRun,
  onCancel,
}: {
  state: TranscriptionState;
  hasAudio: boolean;
  onRun: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('notes');
  if (state.status === 'downloading' || state.status === 'running') {
    const percent = formatNumber(Math.round(state.progress * 100));
    return (
      <View style={styles.statusRow}>
        <ActivityIndicator size="small" color={colors.ink} />
        <Text style={[text.small, styles.statusText]}>
          {state.status === 'downloading'
            ? t('voice.downloading', { percent })
            : t('voice.transcribing', { percent })}
        </Text>
        <Pressable accessibilityRole="button" onPress={onCancel} hitSlop={8}>
          <Text style={styles.link}>{t('common:cancel')}</Text>
        </Pressable>
      </View>
    );
  }
  if (state.status === 'error') {
    return (
      <View style={styles.errorBox}>
        <Text style={styles.errorText}>{transcriptionErrorText(state, t)}</Text>
        {state.code !== 'not-configured' && state.code !== 'unsupported' ? (
          <Pressable accessibilityRole="button" onPress={onRun}>
            <Text style={styles.link}>{t('common:retry')}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }
  if (hasAudio) {
    return (
      <Pressable accessibilityRole="button" onPress={onRun} style={styles.runButton}>
        <Ionicons name="text-outline" size={16} color={colors.ink} />
        <Text style={styles.runText}>
          {state.status === 'done' ? t('voice.transcribeAgain') : t('voice.transcribeNow')}
        </Text>
      </Pressable>
    );
  }
  return null;
}

export function transcriptionErrorText(
  state: Extract<TranscriptionState, { status: 'error' }>,
  t: TFunction,
): string {
  switch (state.code) {
    case 'not-configured':
      return t('voice.notConfigured');
    case 'unsupported':
      return t('voice.transcribeUnsupported');
    case 'offline':
      return t('voice.offline');
    case 'download-failed':
      return t('voice.downloadFailed');
    default:
      return t('voice.failed', { message: state.message });
  }
}

const styles = StyleSheet.create({
  panel: {
    alignItems: 'center',
    gap: 14,
    borderRadius: 18,
    backgroundColor: colors.ground,
    padding: 16,
  },
  bars: { flexDirection: 'row', alignItems: 'center', gap: 3, height: 48 },
  bar: { width: 4, borderRadius: 2 },
  clock: { fontSize: 30, lineHeight: 38 },
  recButton: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopSquare: { width: 22, height: 22, borderRadius: 5, backgroundColor: '#FB923C' },
  recHint: { ...text.caption, marginTop: -6 },
  playback: { flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'stretch' },
  playButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.4 },
  track: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    overflow: 'hidden',
  },
  trackFill: { height: 4, backgroundColor: colors.ink },
  playTime: { fontSize: 12, color: colors.muted },
  discard: { height: 40, alignSelf: 'stretch' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    alignSelf: 'stretch',
  },
  rowLabel: { fontSize: 14, color: colors.ink },
  hint: { ...text.caption, alignSelf: 'stretch' },
  transcribeBlock: { alignSelf: 'stretch', gap: 10 },
  languages: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  langChip: {
    height: 30,
    paddingHorizontal: 12,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  langChipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  langText: { fontSize: 13, color: colors.ink },
  langTextOn: { color: colors.onInk },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusText: { flex: 1 },
  runButton: {
    alignSelf: 'flex-start',
    height: 34,
    paddingHorizontal: 12,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  runText: { fontSize: 13, color: colors.ink },
  transcript: {
    minHeight: 72,
    padding: 10,
    borderRadius: radii.inset,
    backgroundColor: colors.card,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
    textAlignVertical: 'top',
  },
  errorBox: {
    alignSelf: 'stretch',
    gap: 4,
    padding: 10,
    borderRadius: radii.inset,
    backgroundColor: colors.errorBg,
  },
  errorText: { fontSize: 13, lineHeight: 19, color: colors.error },
  link: { fontSize: 13, color: colors.link, fontWeight: '500' },
});
