import type { Language } from '@hereandthen/core';

/**
 * Collects every `locales/<language>/<namespace>.json`. Metro resolves `require.context` at build
 * time, so adding a namespace is only a matter of adding the three files: no shared list to edit.
 *
 * Convention: one namespace per feature (`sources`, `map`, `gallery`, `photo`, `fix`, `heading`),
 * named after the file; `common` holds words shared by several features; `tabs` holds tab names.
 * Every namespace has a file in each of `en`, `zh-Hans` and `ja`. Texts with a count use `tCount`
 * (./count.ts): keys `<key>` and `<key>One`, both in every language.
 */
const context = require.context('./locales', true, /^\.\/[^/]+\/[^/]+\.json$/);

type Resources = Record<Language, Record<string, Record<string, unknown>>>;

function collect(): Resources {
  const out: Resources = { en: {}, 'zh-Hans': {}, ja: {} };
  for (const key of context.keys()) {
    const match = /^\.\/([^/]+)\/([^/]+)\.json$/.exec(key);
    if (!match) continue;
    const [, language, namespace] = match;
    const bucket = out[language as Language];
    if (bucket && namespace) bucket[namespace] = context<Record<string, unknown>>(key);
  }
  return out;
}

export const resources = collect();
