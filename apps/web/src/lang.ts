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
  tagline: string;
  notFound: string;
  notFoundHint: string;
  badGateway: string;
  badGatewayHint: string;
  /** "Open in the app" and the sentence that goes with it. */
  openInApp: string;
  openInAppHint: string;
  // blog
  blogDescription: (author: string) => string;
  routeLabel: string;
  stopsHeading: string;
  onSite: string;
  voiceNote: string;
  textNote: string;
  dayLabel: (day: number) => string;
  statDays: string;
  statDistance: string;
  statStops: string;
  statPhotos: string;
  // place
  unnamedPlace: string;
  placeDescription: (name: string, photos: number, photographers: number) => string;
  statOnSitePhotos: string;
  statPhotographers: string;
  statFavorites: string;
  rangeLabel: string;
  ranges: Record<'recent30d' | 'season' | 'all', string>;
  slotLabel: string;
  slots: Record<'any' | 'dawn' | 'day' | 'sunset' | 'night', string>;
  filteredCount: (shown: number, all: number) => string;
  headingTitle: string;
  headingNone: string;
  headingMost: (direction: string) => string;
  /** N, E, S, W on the compass drawing. */
  cardinals: [string, string, string, string];
  /** The eight sectors clockwise from north, as a direction word. */
  directions: [string, string, string, string, string, string, string, string];
  photosHeading: string;
  noPhotos: string;
  morePhotos: string;
  routesHeading: string;
  nearbyHeading: string;
  nearbyPhotos: (n: number) => string;
  routeMeta: (author: string, stops: number) => string;
  stopsCount: (n: number) => string;
};

const STRINGS: Record<WebLang, Strings> = {
  en: {
    appName: 'HereAndThen',
    tagline: 'Photos, places and travel notes, shared from where they happened.',
    notFound: 'Page not found',
    notFoundHint: 'This page does not exist, or its author has taken it down.',
    badGateway: 'Something went wrong',
    badGatewayHint: 'The page could not be loaded right now. Please try again in a moment.',
    openInApp: 'Open in the app',
    openInAppHint: 'Favorite, follow and comment in the HereAndThen app.',
    blogDescription: (author) => `A travel note by ${author}`,
    routeLabel: 'Route',
    stopsHeading: 'Stops',
    onSite: 'On site',
    voiceNote: 'Voice note',
    textNote: 'Note',
    dayLabel: (day) => `Day ${day}`,
    statDays: 'Days',
    statDistance: 'km',
    statStops: 'Stops',
    statPhotos: 'Photos',
    unnamedPlace: 'Unnamed place',
    placeDescription: (name, photos, photographers) =>
      `${name}: ${photos} on-site photos from ${photographers} photographers`,
    statOnSitePhotos: 'On-site photos',
    statPhotographers: 'Photographers',
    statFavorites: 'Favorites',
    rangeLabel: 'Time range',
    ranges: { recent30d: 'Last 30 days', season: 'This season', all: 'All time' },
    slotLabel: 'Time of day',
    slots: { any: 'Any time', dawn: 'Dawn', day: 'Daytime', sunset: 'Sunset', night: 'Night' },
    filteredCount: (shown, all) => `${shown} of ${all} on-site photos`,
    headingTitle: 'Where the photos point',
    headingNone: 'No shooting directions are shared for these photos.',
    headingMost: (direction) => `Most photos face ${direction}.`,
    cardinals: ['N', 'E', 'S', 'W'],
    directions: [
      'north',
      'northeast',
      'east',
      'southeast',
      'south',
      'southwest',
      'west',
      'northwest',
    ],
    photosHeading: 'On-site photos',
    noPhotos: 'No on-site photos match this filter yet.',
    morePhotos: 'More photos',
    routesHeading: 'Routes passing here',
    nearbyHeading: 'Nearby',
    nearbyPhotos: (n) => `${n} photos`,
    routeMeta: (author, stops) => `${author} · ${stops} stops`,
    stopsCount: (n) => `${n} stops`,
  },
  'zh-Hans': {
    appName: 'HereAndThen',
    tagline: '照片、地点和游记，在它们发生的地方分享。',
    notFound: '找不到这个页面',
    notFoundHint: '这个页面不存在，或作者已经把它撤回。',
    badGateway: '出了点问题',
    badGatewayHint: '暂时无法加载这个页面，请稍后再试。',
    openInApp: '在 App 中打开',
    openInAppHint: '在 HereAndThen App 里收藏、关注和评论。',
    blogDescription: (author) => `${author} 的游记`,
    routeLabel: '路线',
    stopsHeading: '路线要点',
    onSite: '实地',
    voiceNote: '语音笔记',
    textNote: '笔记',
    dayLabel: (day) => `第 ${day} 天`,
    statDays: '天',
    statDistance: '公里',
    statStops: '站',
    statPhotos: '照片',
    unnamedPlace: '未命名地点',
    placeDescription: (name, photos, photographers) =>
      `${name}：${photographers} 位拍摄者的 ${photos} 张实地照片`,
    statOnSitePhotos: '实地照片',
    statPhotographers: '位拍摄者',
    statFavorites: '收藏',
    rangeLabel: '时间范围',
    ranges: { recent30d: '近 30 天', season: '同一季节', all: '全部' },
    slotLabel: '时段',
    slots: { any: '不限时段', dawn: '清晨', day: '白天', sunset: '日落', night: '夜晚' },
    filteredCount: (shown, all) => `${all} 张实地照片中的 ${shown} 张`,
    headingTitle: '拍摄朝向分布',
    headingNone: '这些照片没有公开拍摄朝向。',
    headingMost: (direction) => `多数照片朝${direction}拍。`,
    cardinals: ['北', '东', '南', '西'],
    directions: ['北', '东北', '东', '东南', '南', '西南', '西', '西北'],
    photosHeading: '实地照片',
    noPhotos: '还没有符合这个筛选的实地照片。',
    morePhotos: '更多照片',
    routesHeading: '经过这里的路线',
    nearbyHeading: '附近',
    nearbyPhotos: (n) => `实地照片 ${n}`,
    routeMeta: (author, stops) => `${author} · ${stops} 站`,
    stopsCount: (n) => `${n} 站`,
  },
  ja: {
    appName: 'HereAndThen',
    tagline: '写真、場所、旅行記を、その場所から共有。',
    notFound: 'ページが見つかりません',
    notFoundHint: 'このページは存在しないか、投稿者が取り下げました。',
    badGateway: '問題が発生しました',
    badGatewayHint: '今はこのページを読み込めません。しばらくしてからもう一度お試しください。',
    openInApp: 'アプリで開く',
    openInAppHint: 'HereAndThen アプリでお気に入り、フォロー、コメントができます。',
    blogDescription: (author) => `${author} の旅行記`,
    routeLabel: 'ルート',
    stopsHeading: '立ち寄り先',
    onSite: '現地',
    voiceNote: '音声メモ',
    textNote: 'メモ',
    dayLabel: (day) => `${day}日目`,
    statDays: '日間',
    statDistance: 'km',
    statStops: '立ち寄り',
    statPhotos: '写真',
    unnamedPlace: '名称未設定の場所',
    placeDescription: (name, photos, photographers) =>
      `${name}：${photographers} 人の撮影者による現地写真 ${photos} 枚`,
    statOnSitePhotos: '現地写真',
    statPhotographers: '人の撮影者',
    statFavorites: 'お気に入り',
    rangeLabel: '期間',
    ranges: { recent30d: '直近30日', season: '同じ季節', all: 'すべて' },
    slotLabel: '時間帯',
    slots: { any: '指定なし', dawn: '早朝', day: '昼', sunset: '夕暮れ', night: '夜' },
    filteredCount: (shown, all) => `現地写真 ${all} 枚のうち ${shown} 枚`,
    headingTitle: '撮影方向の分布',
    headingNone: 'これらの写真には撮影方向が公開されていません。',
    headingMost: (direction) => `多くの写真は${direction}向きです。`,
    cardinals: ['北', '東', '南', '西'],
    directions: ['北', '北東', '東', '南東', '南', '南西', '西', '北西'],
    photosHeading: '現地写真',
    noPhotos: 'この条件に合う現地写真はまだありません。',
    morePhotos: 'さらに表示',
    routesHeading: 'ここを通るルート',
    nearbyHeading: '近く',
    nearbyPhotos: (n) => `現地写真 ${n}`,
    routeMeta: (author, stops) => `${author} · ${stops} か所`,
    stopsCount: (n) => `${n} か所`,
  },
};

export const strings = (lang: WebLang): Strings => STRINGS[lang];
