// Helpers of the S3 test tool (`/me/s3`, docs/tech-stack.md section 9): the test text and the
// summary of the timings. Pure, so the numbers the tool shows are tested.

export type S3Language = 'zh' | 'ja' | 'en';

const SENTENCES: Record<S3Language, string> = {
  zh: '今天翻过折多山垭口，海拔表停在四千二百九十八米，傍晚到新都桥，光影大道的光线正好。',
  ja: '今日は折多山の峠を越えて、標高計は四千二百九十八メートルを指し、夕方に新都橋へ着きました。',
  en: 'We crossed the Zheduo pass at 4,298 meters and reached Xinduqiao by evening, when the light was perfect. ',
};

/**
 * Test text of exactly `chars` characters (UTF-16 code units, which for this text is the same as
 * what a person counts), cut into paragraphs of at most `paragraphChars`. The sentence repeats.
 * Used for the "5000 字" document of the S3 criteria.
 */
export function s3Paragraphs(language: S3Language, chars: number, paragraphChars = 240): string[] {
  const sentence = SENTENCES[language];
  const out: string[] = [];
  let left = Math.max(0, Math.floor(chars));
  while (left > 0) {
    const size = Math.min(paragraphChars, left);
    let text = '';
    while (text.length < size) text += sentence;
    out.push(text.slice(0, size));
    left -= size;
  }
  return out;
}

export type TimingSummary = {
  n: number;
  min: number;
  median: number;
  p95: number;
  max: number;
};

/** The value below which `fraction` of the sorted samples fall (nearest rank, no interpolation). */
function nearestRank(sorted: readonly number[], fraction: number): number {
  const rank = Math.max(1, Math.ceil(fraction * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1] as number;
}

/** Median and 95th percentile of timings in ms; null without samples. */
export function summarizeTimings(samples: readonly number[]): TimingSummary | null {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median =
    sorted.length % 2 === 1
      ? (sorted[mid] as number)
      : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
  return {
    n: sorted.length,
    min: sorted[0] as number,
    median,
    p95: nearestRank(sorted, 0.95),
    max: sorted[sorted.length - 1] as number,
  };
}

/** The criterion of S3: the save round trip between the app and the WebView takes at most this. */
export const S3_ROUND_TRIP_LIMIT_MS = 200;

/** Whether the timings meet the criterion: the median and the 95th percentile are within the limit. */
export function meetsRoundTripLimit(summary: TimingSummary | null): boolean | null {
  if (summary === null) return null;
  return summary.median <= S3_ROUND_TRIP_LIMIT_MS && summary.p95 <= S3_ROUND_TRIP_LIMIT_MS;
}
