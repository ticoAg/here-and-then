// The Web pages speak the app's three languages. The visitor's language comes from
// Accept-Language; anything else gets English.

export const WEB_LANGS = ['en', 'zh-Hans', 'ja'] as const;
export type WebLang = (typeof WEB_LANGS)[number];

/** Picks the best supported language from an Accept-Language header (`zh-TW` and `zh-CN` both give `zh-Hans`). */
export function pickLang(header: string | null | undefined): WebLang {
  const wanted = (header ?? '')
    .split(',')
    .map((part) => {
      const [tag = '', q] = part.trim().split(';q=');
      return { tag: tag.toLowerCase(), q: q === undefined ? 1 : Number(q) };
    })
    .filter((x) => x.tag !== '' && Number.isFinite(x.q) && x.q > 0)
    .sort((a, b) => b.q - a.q);
  for (const { tag } of wanted) {
    if (tag.startsWith('zh')) return 'zh-Hans';
    if (tag.startsWith('ja')) return 'ja';
    if (tag.startsWith('en')) return 'en';
  }
  return 'en';
}

export type Strings = {
  appName: string;
  comingSoon: string;
  comingSoonBlog: string;
  comingSoonPlace: string;
  notFound: string;
  openInApp: string;
};

const STRINGS: Record<WebLang, Strings> = {
  en: {
    appName: 'HereAndThen',
    comingSoon: 'Coming soon',
    comingSoonBlog: 'This travel note will be readable here soon.',
    comingSoonPlace: 'Photos of this place will be shown here soon.',
    notFound: 'Page not found',
    openInApp: 'Open in the app',
  },
  'zh-Hans': {
    appName: 'HereAndThen',
    comingSoon: '即将上线',
    comingSoonBlog: '这篇游记很快就可以在这里阅读。',
    comingSoonPlace: '这个地点的照片很快就会显示在这里。',
    notFound: '找不到这个页面',
    openInApp: '在 App 中打开',
  },
  ja: {
    appName: 'HereAndThen',
    comingSoon: '近日公開',
    comingSoonBlog: 'この旅行記はまもなくここで読めるようになります。',
    comingSoonPlace: 'この場所の写真はまもなくここに表示されます。',
    notFound: 'ページが見つかりません',
    openInApp: 'アプリで開く',
  },
};

export const strings = (lang: WebLang): Strings => STRINGS[lang];
