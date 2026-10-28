import { describe, expect, it } from 'vitest';
import { relativeTime, resolveLanguage } from '../src';

describe('resolveLanguage', () => {
  it('maps every Chinese variant to zh-Hans', () => {
    for (const tag of ['zh', 'zh-CN', 'zh-Hans-CN', 'zh-Hant-TW', 'zh_HK']) {
      expect(resolveLanguage([tag])).toBe('zh-Hans');
    }
  });

  it('supports Japanese and English, and is case-insensitive', () => {
    expect(resolveLanguage(['ja-JP'])).toBe('ja');
    expect(resolveLanguage(['EN-us'])).toBe('en');
  });

  it('walks the preference list and falls back', () => {
    expect(resolveLanguage(['fr-FR', 'ja-JP', 'en-US'])).toBe('ja');
    expect(resolveLanguage(['fr-FR', 'de'])).toBe('en');
    expect(resolveLanguage([])).toBe('en');
    expect(resolveLanguage(['de'], 'ja')).toBe('ja');
  });
});

describe('relativeTime', () => {
  const now = 1_800_000_000_000;
  it('buckets by age', () => {
    expect(relativeTime(now - 5_000, now)).toEqual({ unit: 'now' });
    expect(relativeTime(now + 5_000, now)).toEqual({ unit: 'now' });
    expect(relativeTime(now - 2 * 60_000, now)).toEqual({ unit: 'minute', count: 2 });
    expect(relativeTime(now - 59 * 60_000, now)).toEqual({ unit: 'minute', count: 59 });
    expect(relativeTime(now - 3 * 3_600_000 - 1, now)).toEqual({ unit: 'hour', count: 3 });
    expect(relativeTime(now - 2 * 86_400_000, now)).toEqual({ unit: 'day', count: 2 });
    expect(relativeTime(now - 7 * 86_400_000, now)).toEqual({ unit: 'date' });
  });
});
