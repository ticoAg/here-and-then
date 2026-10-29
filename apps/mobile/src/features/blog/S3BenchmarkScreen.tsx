import {
  blogDoc,
  daySection,
  heading,
  meetsRoundTripLimit,
  paragraph,
  S3_ROUND_TRIP_LIMIT_MS,
  summarizeTimings,
  type S3Language,
} from '@hereandthen/blog-schema';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Card } from '@/ui/Card';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing, text } from '@/ui/theme';

import S3EditorDom, { type S3Block, type S3Handle, type S3Stats } from './editor/S3EditorDom';
import type { CaretState } from './editor/use-blog-editor';
import { editorStrings } from './editor-strings';
import { useKeyboardPadding } from './use-keyboard-padding';

const RUNS = 20;
const DOM_OPTIONS = {
  style: { flex: 1 },
  containerStyle: { flex: 1 },
  bounces: false,
  overScrollMode: 'never',
} as const;

const ms = (value: number) => `${value.toFixed(1)} ms`;
const px = (value: number | null) => (value === null ? '—' : `${Math.round(value)} px`);

/** A test document: the day title and a few lines of every script. */
function testDoc(): string {
  return JSON.stringify(
    blogDoc([
      daySection(1, 'S3', [
        heading('S3 editor test'),
        paragraph('中文输入法：在这里输入。'),
        paragraph('日本語の入力：ここに入力します。'),
        paragraph('English input: type here.'),
      ]),
    ]),
  );
}

/** A coloured square for the photo ids of the test blocks. */
function testPicture(id: string): string {
  const hue = [...id].reduce((sum, c) => sum + c.charCodeAt(0) * 7, 0) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="hsl(${hue},45%,70%)"/><text x="160" y="125" font-size="24" text-anchor="middle" fill="#fff">${id}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * S3 (docs/tech-stack.md section 9, issue #4): TipTap in an Expo DOM component on a real phone.
 * It measures what the criteria ask for: no lost characters with Chinese, Japanese and English
 * input, the caret not hidden by the soft keyboard, the custom blocks, a document of 5000
 * characters, and the save round trip between the app and the WebView (at most 200 ms). The
 * numbers and the verdict are for the person who runs it on a phone.
 */
export function S3BenchmarkScreen() {
  const { t } = useTranslation('blog');
  const insets = useSafeAreaInsets();
  const handle = useRef<S3Handle>(null);
  const keyboardPadding = useKeyboardPadding();

  const [stats, setStats] = useState<S3Stats | null>(null);
  const [caret, setCaret] = useState<CaretState | null>(null);
  const [keyboard, setKeyboard] = useState(0);
  const [roundTrips, setRoundTrips] = useState<number[]>([]);
  const [domTrips, setDomTrips] = useState<number[]>([]);
  const [autosaves, setAutosaves] = useState(0);
  const [running, setRunning] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  // The saves the editor asks for by token (`requestSave`) wait here until the answer arrives.
  const waiting = useRef(new Map<number, () => void>());
  const token = useRef(0);

  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (event) => setKeyboard(event.endCoordinates.height),
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboard(0),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const callbacks = useMemo(
    () => ({
      onSave: async (id: number) => {
        // -1: the autosave of the editor; -2: a save the editor started itself for timing.
        if (id < 0) {
          setAutosaves((n) => n + 1);
          return;
        }
        waiting.current.get(id)?.();
        waiting.current.delete(id);
      },
      onTiming: async (elapsed: number) => {
        setDomTrips((list) => [...list.slice(-199), elapsed]);
      },
      onCaret: async (state: CaretState) => setCaret(state),
      onStats: async (next: S3Stats) => setStats(next),
      loadImages: async (ids: string[]) =>
        Object.fromEntries(ids.map((id) => [id, testPicture(id)])),
    }),
    [],
  );

  const measureNative = useCallback(async () => {
    if (running || !handle.current) return;
    setRunning(true);
    setRoundTrips([]);
    const samples: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      token.current += 1;
      const id = token.current;
      const started = performance.now();
      const answered = await Promise.race([
        new Promise<boolean>((resolve) => {
          waiting.current.set(id, () => resolve(true));
          handle.current?.requestSave(id);
        }),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5_000)),
      ]);
      waiting.current.delete(id);
      if (!answered) break;
      samples.push(performance.now() - started);
      setRoundTrips([...samples]);
    }
    setRunning(false);
  }, [running]);

  const nativeSummary = summarizeTimings(roundTrips);
  const domSummary = summarizeTimings(domTrips);
  const verdict = meetsRoundTripLimit(nativeSummary);

  const editor = useMemo(
    () => (
      <S3EditorDom
        ref={handle}
        dom={DOM_OPTIONS}
        initialDoc={testDoc()}
        strings={editorStrings(t)}
        bottomInset={0}
        {...callbacks}
      />
    ),
    [callbacks, t],
  );

  const generate = (language: S3Language) => handle.current?.generate(5000, language);
  const insert = (block: S3Block) => handle.current?.insert(block);

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      onLayout={keyboardPadding.onLayout}
    >
      <ScrollView
        style={styles.panel}
        contentContainerStyle={styles.panelContent}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={text.small}>{t('s3.intro')}</Text>

        <Card style={styles.card}>
          <Text style={text.cardTitle}>{t('s3.document')}</Text>
          <View style={styles.row}>
            {(['zh', 'ja', 'en'] as const).map((language) => (
              <Chip
                key={language}
                label={t(`s3.generate.${language}`)}
                onPress={() => generate(language)}
              />
            ))}
          </View>
          <Text style={text.caption}>
            {stats
              ? t('s3.stats', { chars: stats.chars, bytes: stats.jsonBytes, blocks: stats.blocks })
              : '—'}
          </Text>
          <Text style={text.label}>{t('s3.insert')}</Text>
          <View style={styles.row}>
            {(['paragraph', 'photo', 'grid', 'place', 'route', 'note'] as const).map((block) => (
              <Chip key={block} label={t(`s3.blocks.${block}`)} onPress={() => insert(block)} />
            ))}
          </View>
        </Card>

        <Card style={styles.card}>
          <Text style={text.cardTitle}>{t('s3.roundTrip')}</Text>
          <Text style={text.caption}>
            {t('s3.roundTripHint', { limit: S3_ROUND_TRIP_LIMIT_MS })}
          </Text>
          <Chip
            label={running ? t('s3.measuring') : t('s3.measure', { n: RUNS })}
            onPress={() => void measureNative()}
            disabled={running}
          />
          <Timing label={t('s3.nativeToDom')} summary={nativeSummary} />
          <View style={styles.row}>
            <Chip
              label={t('s3.measureDom', { n: RUNS })}
              onPress={() => handle.current?.measureSaves(RUNS)}
            />
            <Chip label={t('s3.clearDom')} onPress={() => setDomTrips([])} />
          </View>
          <Timing label={t('s3.domToNative')} summary={domSummary} />
          <Text style={text.caption}>{t('s3.autosaves', { n: autosaves })}</Text>
          {verdict !== null ? (
            <Text style={[styles.verdict, { color: verdict ? colors.ink : colors.error }]}>
              {verdict ? t('s3.verdictOk') : t('s3.verdictSlow')}
            </Text>
          ) : null}
        </Card>

        <Card style={styles.card}>
          <Text style={text.cardTitle}>{t('s3.keyboard')}</Text>
          <Line label={t('s3.keyboardHeight')} value={px(keyboard)} />
          <Line label={t('s3.viewportHeight')} value={px(caret?.viewportHeight ?? null)} />
          <Line label={t('s3.scrollerBottom')} value={px(caret?.scrollerBottom ?? null)} />
          <Line label={t('s3.caretBottom')} value={px(caret?.bottom ?? null)} />
          <Line
            label={t('s3.caretVisible')}
            value={caret === null ? '—' : caret.visible ? t('s3.yes') : t('s3.no')}
          />
          <Text style={text.caption}>{t('s3.keyboardHint')}</Text>
        </Card>

        <Pressable
          accessibilityRole="button"
          onPress={() => setShowHelp((v) => !v)}
          style={styles.helpToggle}
        >
          <Text style={styles.helpToggleText}>{t(showHelp ? 's3.hideSteps' : 's3.showSteps')}</Text>
        </Pressable>
        {showHelp ? (
          <Card inset style={styles.card}>
            {(['zh', 'ja', 'en', 'keyboard', 'blocks', 'long'] as const).map((step, i) => (
              <Text key={step} style={text.small}>
                {i + 1}. {t(`s3.steps.${step}`)}
              </Text>
            ))}
          </Card>
        ) : null}
      </ScrollView>

      <View
        style={[
          styles.editor,
          { paddingBottom: keyboard > 0 ? keyboardPadding.padding : insets.bottom },
        ]}
      >
        {editor}
      </View>
    </KeyboardAvoidingView>
  );
}

function Chip({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.chip, disabled && { opacity: 0.5 }]}
    >
      <Text style={styles.chipText}>{label}</Text>
    </Pressable>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.line}>
      <Text style={text.small}>{label}</Text>
      <MonoText style={styles.lineValue}>{value}</MonoText>
    </View>
  );
}

function Timing({
  label,
  summary,
}: {
  label: string;
  summary: ReturnType<typeof summarizeTimings>;
}) {
  const { t } = useTranslation('blog');
  return (
    <View style={styles.timing}>
      <Text style={text.small}>{label}</Text>
      {summary ? (
        <MonoText style={styles.lineValue}>
          {t('s3.timing', {
            n: summary.n,
            median: ms(summary.median),
            p95: ms(summary.p95),
            max: ms(summary.max),
          })}
        </MonoText>
      ) : (
        <MonoText style={styles.lineValue}>—</MonoText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  panel: { maxHeight: '45%', flexGrow: 0 },
  panelContent: { padding: spacing.gutter, gap: 10 },
  card: { gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  chipText: { fontSize: 13, color: colors.ink },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  timing: { gap: 2 },
  lineValue: { fontSize: 12, color: colors.ink },
  verdict: { fontSize: 14, fontWeight: '700' },
  helpToggle: { paddingVertical: 8 },
  helpToggleText: { fontSize: 13, color: colors.link, textAlign: 'center' },
  editor: { flex: 1, minHeight: 240, backgroundColor: colors.card },
});
