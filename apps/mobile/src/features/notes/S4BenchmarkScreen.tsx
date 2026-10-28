import { formatClock, parseWavHeader, realTimeFactor, wavDurationMs } from '@hereandthen/core';
import type { TFunction } from 'i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useVoiceRecorder } from '@/platform/audio';
import { appConfig } from '@/platform/app-config';
import { mediaFiles } from '@/platform/media-files';
import {
  readProcessMemory,
  transcriber,
  type ModelInfo,
  type TranscriptionResult,
} from '@/platform/transcriber';
import { Card } from '@/ui/Card';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing, text } from '@/ui/theme';

import {
  LevelBars,
  RecordingPlayback,
  SpokenLanguageChips,
  type SpokenLanguage,
} from './VoicePanel';

const CLIP_SECONDS = 60;
const SAMPLE_MS = 200;
const THREAD_CHOICES = [0, 2, 4, 6] as const;
const MIB = 1024 * 1024;

type Clip = { uri: string; durationMs: number; source: 'recorded' | 'file' };

type Run = {
  at: number;
  modelId: string;
  sizeOnDeviceBytes: number | undefined;
  threads: number;
  cold: boolean;
  /** The language asked for, `auto` when the model detects it. */
  asked: SpokenLanguage;
  clipMs: number;
  result: TranscriptionResult;
  rssBeforeKb: number | null;
  /** Highest resident size sampled while the model loaded and ran. */
  rssPeakKb: number | null;
  rssAfterKb: number | null;
  /** `VmHWM`: the highest resident size since the process started. */
  hwmKb: number | null;
};

const mb = (kb: number | null) => (kb == null ? '—' : `${(kb / 1024).toFixed(0)} MB`);
const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const mibText = (bytes: number) => `${(bytes / MIB).toFixed(0)} MiB`;

/**
 * S4 (docs/tech-stack.md section 9, issue #5): transcribe 60 seconds of Chinese, Japanese and
 * English speech with whisper.rn on the phone and record what the criteria ask for: the
 * transcription time (target at most 30 s), the readable text for a human to judge, the model
 * size and the memory peak. It only measures; the numbers and the verdict are for the person
 * who runs it on a phone.
 */
export function S4BenchmarkScreen() {
  const { t } = useTranslation('notes');
  const insets = useSafeAreaInsets();
  const supported = transcriber.isSupported();

  const [models, setModels] = useState<ModelInfo[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [baseUrl, setBaseUrl] = useState('');
  const [canDownload, setCanDownload] = useState(transcriber.canDownload());
  const [download, setDownload] = useState<{ id: string; progress: number } | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const [clip, setClip] = useState<Clip | null>(null);
  const [clipError, setClipError] = useState<string | null>(null);
  const recorder = useVoiceRecorder({ maxDurationMs: CLIP_SECONDS * 1000 });

  const [language, setLanguage] = useState<SpokenLanguage>('zh-Hans');
  const [threads, setThreads] = useState<number>(0);
  const [cold, setCold] = useState(true);
  const [running, setRunning] = useState<{
    phase: 'model' | 'transcribe';
    progress: number;
  } | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const abort = useRef<AbortController | null>(null);

  const refreshModels = useCallback(async () => {
    const list = await transcriber.listModels();
    setModels(list);
    const current = await transcriber.getModel();
    if (current) setSelected(current.id);
  }, []);

  useEffect(() => {
    // Reads the models on this device once; the state is the result of that read.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshModels();
    return () => abort.current?.abort();
  }, [refreshModels]);

  // ---- models ------------------------------------------------------------------------------------
  const applyBaseUrl = () => {
    transcriber.setModelBaseUrl(baseUrl.trim() === '' ? null : baseUrl);
    setCanDownload(transcriber.canDownload());
  };

  const choose = (id: string) => {
    transcriber.selectModel(id);
    setSelected(id);
    setCanDownload(transcriber.canDownload());
  };

  const fetchModel = async (id: string) => {
    choose(id);
    setDownloadError(null);
    setDownload({ id, progress: 0 });
    try {
      await transcriber.ensureModel((progress) => setDownload({ id, progress }), { modelId: id });
    } catch (e) {
      setDownloadError(describeError(e, t));
    } finally {
      setDownload(null);
      await refreshModels();
    }
  };

  const removeModel = async (id: string) => {
    await transcriber.deleteModel(id);
    await refreshModels();
  };

  // ---- the clip ----------------------------------------------------------------------------------
  const clipUri = mediaFiles.uriOf('s4/clip.wav');

  const toggleRecording = async () => {
    setClipError(null);
    if (recorder.state === 'recording') {
      const ms = await recorder.stop();
      if (ms) setClip({ uri: clipUri, durationMs: ms, source: 'recorded' });
      return;
    }
    mediaFiles.ensureDir('s4');
    mediaFiles.remove('s4/clip.wav');
    recorder.reset();
    setClip(null);
    const result = await recorder.start(clipUri);
    if (result !== 'ok')
      setClipError(t(result === 'denied' ? 'voice.micDenied' : 'voice.micError'));
  };

  // The recorder stops by itself at the limit: take the clip then.
  useEffect(() => {
    if (recorder.state === 'stopped' && recorder.durationMs > 0 && clip?.source !== 'file') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setClip({ uri: clipUri, durationMs: recorder.durationMs, source: 'recorded' });
    }
  }, [recorder.state, recorder.durationMs, clip?.source, clipUri]);

  const chooseFile = async () => {
    setClipError(null);
    try {
      const uri = await mediaFiles.pickFileToCache({
        mimeTypes: ['audio/wav', 'audio/x-wav', '*/*'],
      });
      if (!uri) return;
      const header = parseWavHeader(mediaFiles.readBytes(uri, 4096) ?? new Uint8Array(0));
      if (!header || header.bitsPerSample !== 16) {
        setClipError(t('s4.notWav'));
        return;
      }
      recorder.reset();
      setClip({
        uri,
        durationMs: wavDurationMs(header, mediaFiles.sizeOfUri(uri)),
        source: 'file',
      });
    } catch (e) {
      setClipError(e instanceof Error ? e.message : String(e));
    }
  };

  // ---- a run -------------------------------------------------------------------------------------
  const selectedModel = models.find((m) => m.id === selected);
  const canRun = supported && !!clip && !!selectedModel?.ready && running == null;

  const run = async () => {
    if (!clip || !selectedModel) return;
    setRunError(null);
    const controller = new AbortController();
    abort.current = controller;
    if (cold) await transcriber.release();
    const before = readProcessMemory();
    let peak = before?.rssKb ?? null;
    const sampler = setInterval(() => {
      const now = readProcessMemory();
      if (now && (peak == null || now.rssKb > peak)) peak = now.rssKb;
    }, SAMPLE_MS);
    setRunning({ phase: 'model', progress: 0 });
    try {
      const result = await transcriber.transcribe(
        clip.uri,
        language === 'auto' ? undefined : language,
        {
          modelId: selectedModel.id,
          maxThreads: threads === 0 ? undefined : threads,
          signal: controller.signal,
          onProgress: (progress) => setRunning({ phase: 'transcribe', progress }),
        },
      );
      const after = readProcessMemory();
      if (after && (peak == null || after.rssKb > peak)) peak = after.rssKb;
      setRuns((list) => [
        {
          at: Date.now(),
          modelId: result.modelId,
          sizeOnDeviceBytes: selectedModel.sizeOnDeviceBytes,
          threads,
          cold,
          asked: language,
          clipMs: clip.durationMs,
          result,
          rssBeforeKb: before?.rssKb ?? null,
          rssPeakKb: peak,
          rssAfterKb: after?.rssKb ?? null,
          hwmKb: after?.peakRssKb ?? null,
        },
        ...list,
      ]);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setRunError(describeError(e, t));
    } finally {
      clearInterval(sampler);
      setRunning(null);
    }
  };

  const memoryReadable = readProcessMemory() != null;
  const recording = recorder.state === 'recording';

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={text.body}>{t('s4.intro')}</Text>

      {!supported ? <Notice tone="error">{t('s4.unsupported')}</Notice> : null}

      <Card style={styles.card}>
        <Text style={text.cardTitle}>{t('s4.models')}</Text>
        {!canDownload && !models.some((m) => m.ready) ? (
          <Notice tone="warn">{t('s4.notConfigured')}</Notice>
        ) : null}
        <Text style={text.caption}>
          {t('s4.source', { url: appConfig.modelBaseUrl || t('s4.sourceNone') })}
        </Text>
        <TextInput
          accessibilityLabel={t('s4.sourceOverride')}
          value={baseUrl}
          onChangeText={setBaseUrl}
          onEndEditing={applyBaseUrl}
          placeholder="https://…/whisper"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
        />
        <Text style={text.caption}>{t('s4.sourceHint')}</Text>

        {models.map((m) => {
          const downloading = download?.id === m.id;
          return (
            <View key={m.id} style={styles.modelRow}>
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected: selected === m.id }}
                onPress={() => choose(m.id)}
                style={styles.modelMain}
              >
                <View style={[styles.radio, selected === m.id && styles.radioOn]} />
                <View style={styles.flex}>
                  <Text style={styles.modelName}>
                    {m.id}
                    {m.quantized ? `  ${t('s4.quantized')}` : ''}
                  </Text>
                  <Text style={text.caption}>
                    {m.ready
                      ? t('s4.onDevice', { size: mibText(m.sizeOnDeviceBytes ?? m.sizeBytes) })
                      : t('s4.download', { size: mibText(m.sizeBytes) })}
                  </Text>
                </View>
              </Pressable>
              {downloading ? (
                <View style={styles.progress}>
                  <ActivityIndicator size="small" color={colors.ink} />
                  <MonoText style={styles.progressText}>
                    {Math.round((download?.progress ?? 0) * 100)}%
                  </MonoText>
                </View>
              ) : m.ready ? (
                <Pressable accessibilityRole="button" onPress={() => void removeModel(m.id)}>
                  <Text style={styles.link}>{t('s4.delete')}</Text>
                </Pressable>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  disabled={!canDownload || download != null}
                  onPress={() => void fetchModel(m.id)}
                  style={(!canDownload || download != null) && styles.dim}
                >
                  <Text style={styles.link}>{t('s4.fetch')}</Text>
                </Pressable>
              )}
            </View>
          );
        })}
        {downloadError ? <Notice tone="error">{downloadError}</Notice> : null}
      </Card>

      <Card style={styles.card}>
        <Text style={text.cardTitle}>{t('s4.clip')}</Text>
        <Text style={text.caption}>{t('s4.clipHint', { n: CLIP_SECONDS })}</Text>
        <LevelBars levels={recorder.levels} active={recording} />
        <MonoText medium style={styles.clock}>
          {formatClock(recording ? recorder.durationMs : (clip?.durationMs ?? 0))}
        </MonoText>
        <PrimaryButton
          label={recording ? t('voice.stop') : t('s4.record')}
          onPress={() => void toggleRecording()}
        />
        <OutlineButton
          label={t('s4.chooseFile')}
          onPress={() => void chooseFile()}
          disabled={recording}
        />
        {clipError ? <Notice tone="error">{clipError}</Notice> : null}
        {clip ? (
          <>
            <Text style={text.small}>
              {clip.source === 'recorded' ? t('s4.clipRecorded') : t('s4.clipFile')} ·{' '}
              {formatClock(clip.durationMs)}
            </Text>
            <RecordingPlayback key={`${clip.uri}-${clip.durationMs}`} uri={clip.uri} />
          </>
        ) : null}
      </Card>

      <Card style={styles.card}>
        <Text style={text.cardTitle}>{t('s4.run')}</Text>
        <Text style={text.caption}>{t('s4.language')}</Text>
        <SpokenLanguageChips value={language} onChange={setLanguage} />
        <Text style={text.caption}>{t('s4.threads')}</Text>
        <View style={styles.chips}>
          {THREAD_CHOICES.map((n) => (
            <Pressable
              key={n}
              accessibilityRole="button"
              accessibilityState={{ selected: threads === n }}
              onPress={() => setThreads(n)}
              style={[styles.chip, threads === n && styles.chipOn]}
            >
              <Text style={[styles.chipText, threads === n && styles.chipTextOn]}>
                {n === 0 ? t('s4.threadsAuto') : String(n)}
              </Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.switchRow}>
          <View style={styles.flex}>
            <Text style={styles.modelName}>{t('s4.cold')}</Text>
            <Text style={text.caption}>{t('s4.coldHint')}</Text>
          </View>
          <Switch
            value={cold}
            onValueChange={setCold}
            trackColor={{ false: colors.border, true: colors.ink }}
            thumbColor={colors.card}
          />
        </View>
        {!memoryReadable ? <Notice>{t('s4.noMemory')}</Notice> : null}
        {running ? (
          <View style={styles.progress}>
            <ActivityIndicator size="small" color={colors.ink} />
            <Text style={text.small}>
              {running.phase === 'model' ? t('s4.loading') : t('s4.transcribing')}{' '}
              {running.phase === 'transcribe' ? `${Math.round(running.progress * 100)}%` : ''}
            </Text>
            <Pressable accessibilityRole="button" onPress={() => abort.current?.abort()}>
              <Text style={styles.link}>{t('common:cancel')}</Text>
            </Pressable>
          </View>
        ) : null}
        <PrimaryButton label={t('s4.start')} onPress={() => void run()} disabled={!canRun} />
        {runError ? <Notice tone="error">{runError}</Notice> : null}
      </Card>

      {runs.map((r) => (
        <RunCard key={r.at} run={r} />
      ))}
      {runs.length > 0 ? (
        <Card style={styles.card}>
          <Text style={text.cardTitle}>{t('s4.summary')}</Text>
          <Text style={text.caption}>{t('s4.summaryHint')}</Text>
          <MonoText selectable style={styles.report}>
            {report(runs)}
          </MonoText>
          <OutlineButton label={t('s4.clear')} onPress={() => setRuns([])} />
        </Card>
      ) : null}
    </ScrollView>
  );
}

function RunCard({ run }: { run: Run }) {
  const { t } = useTranslation('notes');
  const factor = realTimeFactor(run.result.elapsedMs, run.clipMs);
  return (
    <Card style={styles.card}>
      <Text style={text.cardTitle}>
        {run.modelId} · {t(`language.${run.asked}`)}
        {run.cold ? ` · ${t('s4.coldTag')}` : ''}
      </Text>
      <Row label={t('s4.rowClip')} value={seconds(run.clipMs)} />
      <Row
        label={t('s4.rowLoad')}
        value={run.result.loadMs > 0 ? seconds(run.result.loadMs) : '—'}
      />
      <Row label={t('s4.rowTranscribe')} value={seconds(run.result.elapsedMs)} strong />
      <Row
        label={t('s4.rowTarget')}
        value={run.result.elapsedMs <= 30_000 ? t('s4.within') : t('s4.over')}
      />
      <Row label={t('s4.rowRtf')} value={factor == null ? '—' : factor.toFixed(2)} />
      <Row label={t('s4.rowDetected')} value={run.result.language} />
      <Row
        label={t('s4.rowThreads')}
        value={run.threads === 0 ? t('s4.threadsAuto') : String(run.threads)}
      />
      <Row
        label={t('s4.rowFile')}
        value={run.sizeOnDeviceBytes ? mibText(run.sizeOnDeviceBytes) : '—'}
      />
      <Row label={t('s4.rowRssBefore')} value={mb(run.rssBeforeKb)} />
      <Row label={t('s4.rowRssPeak')} value={mb(run.rssPeakKb)} strong />
      <Row label={t('s4.rowRssAfter')} value={mb(run.rssAfterKb)} />
      <Row label={t('s4.rowHwm')} value={mb(run.hwmKb)} />
      <Text style={text.caption}>{t('s4.resultText')}</Text>
      <Text selectable style={styles.resultText}>
        {run.result.text === '' ? t('s4.empty') : run.result.text}
      </Text>
    </Card>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={text.small}>{label}</Text>
      <MonoText medium={strong} style={styles.rowValue}>
        {value}
      </MonoText>
    </View>
  );
}

/** One line per run, tab separated, to paste into the issue. */
function report(runs: readonly Run[]): string {
  const header = [
    'model',
    'lang_asked',
    'lang_detected',
    'threads',
    'cold',
    'clip_s',
    'load_s',
    'transcribe_s',
    'rtf',
    'rss_peak_mb',
    'vmhwm_mb',
    'file_mib',
  ].join('\t');
  const lines = [...runs]
    .reverse()
    .map((r) =>
      [
        r.modelId,
        r.asked,
        r.result.language,
        r.threads === 0 ? 'auto' : r.threads,
        r.cold ? 'cold' : 'warm',
        (r.clipMs / 1000).toFixed(1),
        (r.result.loadMs / 1000).toFixed(2),
        (r.result.elapsedMs / 1000).toFixed(2),
        realTimeFactor(r.result.elapsedMs, r.clipMs)?.toFixed(2) ?? '',
        r.rssPeakKb == null ? '' : (r.rssPeakKb / 1024).toFixed(0),
        r.hwmKb == null ? '' : (r.hwmKb / 1024).toFixed(0),
        r.sizeOnDeviceBytes ? (r.sizeOnDeviceBytes / MIB).toFixed(0) : '',
      ].join('\t'),
    );
  return [header, ...lines].join('\n');
}

function describeError(error: unknown, t: TFunction): string {
  const code = (error as { code?: string }).code;
  if (code === 'not-configured') return t('voice.notConfigured');
  if (code === 'offline') return t('voice.offline');
  if (code === 'download-failed') return t('voice.downloadFailed');
  if (code === 'unsupported') return t('voice.transcribeUnsupported');
  return t('voice.failed', { message: error instanceof Error ? error.message : String(error) });
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { padding: spacing.gutter, gap: 12 },
  card: { gap: 10 },
  input: {
    height: 44,
    paddingHorizontal: 12,
    borderRadius: radii.inset,
    borderWidth: 1,
    borderColor: colors.border,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: colors.card,
  },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
  },
  modelMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  modelName: { fontSize: 14, fontWeight: '500', color: colors.ink },
  radio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: colors.placeholder,
  },
  radioOn: { borderColor: colors.ink, backgroundColor: colors.ink },
  link: { fontSize: 13, color: colors.link, fontWeight: '500' },
  dim: { opacity: 0.4 },
  progress: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  progressText: { fontSize: 13 },
  clock: { fontSize: 30, lineHeight: 38, textAlign: 'center' },
  chips: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  chip: {
    height: 30,
    paddingHorizontal: 12,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 13, color: colors.ink },
  chipTextOn: { color: colors.onInk },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  rowValue: { fontSize: 13 },
  resultText: {
    fontSize: 15,
    lineHeight: 24,
    color: colors.ink,
    padding: 10,
    borderRadius: radii.inset,
    backgroundColor: colors.ground,
  },
  report: { fontSize: 11, lineHeight: 16 },
});
