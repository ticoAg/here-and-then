import { i18n } from '@/i18n';

/** 12486 as "12,486" (or the locale's grouping). Uses the current UI language. */
export function formatNumber(n: number): string {
  return n.toLocaleString(i18n.language || 'en');
}
