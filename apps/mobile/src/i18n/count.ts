import type { TFunction } from 'i18next';

/**
 * Text with a count, such as "1 minute ago" / "2 minutes ago". Uses `<key>One` for exactly one
 * and `<key>` otherwise, and passes the count as `{{n}}`. Every language defines both keys (the
 * same text where the language has no singular).
 *
 * It does this instead of i18next's plural keys because those need `Intl.PluralRules`, which
 * Hermes may not provide. Languages with more plural forms than one/other need a real solution.
 */
export function tCount(
  t: TFunction,
  key: string,
  n: number,
  values: Record<string, unknown> = {},
): string {
  return t(n === 1 ? `${key}One` : key, { ...values, n });
}
