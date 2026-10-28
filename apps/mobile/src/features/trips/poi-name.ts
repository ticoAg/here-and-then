/**
 * The name of a place for the UI language: the exact tag (`zh-Hans`), then the language part
 * (`zh`), then English, then any name. Null when the place has no names. `names` is
 * `pois.names` (BCP 47 tag to name).
 */
export function pickPoiName(
  names: Record<string, string> | null | undefined,
  language: string,
): string | null {
  if (!names) return null;
  const base = language.split('-')[0] ?? language;
  const entries = Object.entries(names).filter(([, v]) => typeof v === 'string' && v.trim() !== '');
  const exact = entries.find(([k]) => k === language);
  if (exact) return exact[1];
  const sameLanguage = entries.find(([k]) => k.split('-')[0] === base);
  if (sameLanguage) return sameLanguage[1];
  const english = entries.find(([k]) => k.split('-')[0] === 'en');
  return english?.[1] ?? entries[0]?.[1] ?? null;
}
