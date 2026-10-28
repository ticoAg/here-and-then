/**
 * The name of a place in the UI language: the exact tag, then the same primary language, then
 * English, then whatever name exists. Null for a place without any name.
 */
export function poiDisplayName(names: Record<string, string> | null, language: string): string | null {
  if (!names) return null;
  const primary = language.split('-')[0] ?? language;
  const keys = Object.keys(names);
  const pick =
    names[language] ??
    names[keys.find((k) => k.split('-')[0] === primary) ?? ''] ??
    names.en ??
    names[keys[0] ?? ''];
  return pick?.trim() || null;
}
