import { colors, radii } from '../../../ui/theme';

// The CSS of the editor page, built from the app's design tokens (src/ui/theme.ts) so the
// WebView looks like the prototype's screen 20. The page is a flex column: a scrolling document
// and the insert bar, which stays above the keyboard because the WebView itself is resized.

const font = `-apple-system, 'Noto Sans SC', 'Noto Sans JP', 'Roboto', system-ui, sans-serif`;
const mono = `ui-monospace, 'IBM Plex Mono', 'Roboto Mono', monospace`;

export const editorCss = `
*, *::before, *::after { box-sizing: border-box; }
html, body, #root { margin: 0; height: 100%; }
body { background: ${colors.card}; color: ${colors.ink}; font-family: ${font};
  -webkit-text-size-adjust: 100%; -webkit-tap-highlight-color: transparent; overscroll-behavior: none; }
button, input, textarea { font-family: inherit; color: inherit; }
button { cursor: pointer; }
.page { width: 100%; height: 100%; display: flex; flex-direction: column; background: ${colors.card}; }
.scroll { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 16px 16px 32px;
  display: flex; flex-direction: column; gap: 16px; scroll-padding-bottom: 96px; }
.mono { font-family: ${mono}; }

.banner { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-radius: ${radii.control}px; background: ${colors.ground}; }
.banner svg { flex-shrink: 0; }
.banner span { flex: 1; font-size: 13px; line-height: 1.5; color: ${colors.inkSoft}; }
.banner button { height: 32px; padding: 0 10px; border-radius: ${radii.chip}px; border: 1px solid ${colors.border}; background: ${colors.card}; font-size: 12px; flex-shrink: 0; }
.banner button:disabled { opacity: 0.5; }
.banner.problem { background: ${colors.errorBg}; }
.banner.problem span { color: ${colors.error}; }
.banner.warn { background: ${colors.warnBg}; }
.banner.warn span { color: ${colors.warn}; }
.page.busy .cover button, .page.busy .head, .page.busy .blog-doc, .page.busy .bar { pointer-events: none; opacity: 0.55; }

.cover { position: relative; height: 210px; border-radius: ${radii.card}px; overflow: hidden; background: #B9CFD9; flex-shrink: 0; }
.cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.cover .cover-empty { height: 100%; display: flex; align-items: center; justify-content: center; color: ${colors.muted}; font-size: 13px; }
.cover button { position: absolute; right: 10px; bottom: 10px; height: 32px; padding: 0 12px; border-radius: 999px; border: 0; background: rgba(255,255,255,0.92); font-size: 12px; }

.head { display: flex; flex-direction: column; gap: 8px; }
.title { width: 100%; border: 0; padding: 0; margin: 0; resize: none; overflow: hidden; outline: none; background: transparent;
  font-size: 24px; line-height: 1.35; font-weight: 700; }
.title::placeholder { color: ${colors.placeholder}; }
.meta { font-size: 13px; color: ${colors.muted}; }

.blog-doc { display: flex; flex-direction: column; gap: 16px; outline: none; min-height: 120px; }
.blog-doc p { margin: 0; font-size: 15px; line-height: 1.75; color: #2A302C; min-height: 1.75em; word-break: break-word; }
.blog-doc h3 { margin: 8px 0 0; font-size: 18px; font-weight: 700; line-height: 1.4; }
.blog-doc h4 { margin: 4px 0 0; font-size: 16px; font-weight: 700; line-height: 1.4; }
.blog-doc a { color: ${colors.link}; text-decoration: underline; }
.ProseMirror-selectednode > .blk, .blk.ProseMirror-selectednode { outline: 2px solid ${colors.ink}; outline-offset: 2px; border-radius: ${radii.control}px; }
.ProseMirror-gapcursor { display: none; pointer-events: none; position: relative; }
.ProseMirror-gapcursor::after { content: ''; display: block; position: absolute; top: -2px; width: 20px; border-top: 1px solid ${colors.ink};
  animation: pm-blink 1.1s steps(2, start) infinite; }
@keyframes pm-blink { to { visibility: hidden; } }
.ProseMirror-focused .ProseMirror-gapcursor { display: block; }

.day { display: flex; flex-direction: column; gap: 12px; }
.day-head { display: flex; align-items: center; gap: 8px; }
.day-head.folded { height: 52px; padding: 0 14px; border-radius: ${radii.control}px; background: ${colors.ground}; }
.day-title { flex: 1; min-width: 0; border: 0; padding: 0; background: transparent; outline: none; font-size: 18px; font-weight: 700; margin-top: 8px; }
.day-head.folded .day-title { margin-top: 0; }
.day-title::placeholder { color: ${colors.placeholder}; }
.day-folded-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; text-align: left; border: 0; background: transparent; padding: 0; }
.day-folded-text b { font-size: 15px; }
.day-folded-text small { font-size: 12px; color: ${colors.muted}; }
.chevron { width: 36px; height: 36px; border: 0; background: transparent; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.day-head.folded .chevron { width: 24px; }
.day-body > [data-node-view-content-react] { display: flex; flex-direction: column; gap: 12px; }
.day-body.hidden { display: none; }
.day-empty { font-size: 13px; color: ${colors.placeholder}; }

.blk { position: relative; }
.blk-actions { display: flex; gap: 6px; justify-content: flex-end; margin-top: 6px; }
.blk-actions button { width: 40px; height: 36px; border-radius: ${radii.chip}px; border: 1px solid ${colors.border}; background: ${colors.card}; font-size: 16px; line-height: 1; }
.blk-actions button.danger { color: ${colors.error}; border-color: ${colors.error}; }
.blk-actions button:disabled { opacity: 0.35; }

.photo-one { border-radius: ${radii.card}px; overflow: hidden; background: ${colors.surface2}; aspect-ratio: 4 / 3; position: relative; }
.photo-one img, .grid img { width: 100%; height: 100%; object-fit: cover; display: block; }
.caption { width: 100%; margin-top: 6px; border: 0; border-bottom: 1px solid ${colors.divider}; padding: 4px 0; background: transparent; outline: none; font-size: 13px; color: ${colors.inkSoft}; }
.grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; }
.grid .cell { position: relative; height: 112px; border-radius: ${radii.chip}px; overflow: hidden; background: ${colors.surface2}; }
.noimg { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 11px; color: ${colors.placeholder}; text-align: center; padding: 4px; }
.noimg.loading { background: linear-gradient(90deg, ${colors.surface2}, ${colors.divider}, ${colors.surface2}); background-size: 200% 100%; animation: shimmer 1.2s linear infinite; color: transparent; }
@keyframes shimmer { to { background-position: -200% 0; } }

.poi { display: flex; align-items: center; gap: 12px; padding: 10px; border-radius: 14px; border: 1px solid ${colors.tabBorder}; background: ${colors.card}; }
.poi .tile { width: 52px; height: 52px; border-radius: ${radii.inset}px; background: ${colors.surface2}; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.poi .text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.poi .name { font-size: 15px; font-weight: 700; overflow-wrap: anywhere; }
.poi .sub { font-size: 12px; color: ${colors.muted}; }
.pill { height: 22px; padding: 0 8px 0 6px; border-radius: 999px; background: ${colors.ink}; color: ${colors.onInk}; font-size: 11px; display: flex; align-items: center; gap: 3px; flex-shrink: 0; }

.quote { margin: 0; padding: 12px 14px; border-radius: 14px; background: ${colors.ground}; display: flex; flex-direction: column; gap: 6px; }
.quote textarea { width: 100%; border: 0; resize: none; overflow: hidden; background: transparent; outline: none; padding: 0; font-size: 16px; line-height: 1.6; }
.quote .by { display: flex; align-items: center; gap: 6px; font-size: 12px; color: ${colors.muted}; }

.route { margin: 0; display: flex; flex-direction: column; gap: 8px; }
.route .map { border-radius: ${radii.card}px; overflow: hidden; background: #E8EBE4; line-height: 0; }
.route .map svg { width: 100%; height: auto; display: block; }
.route figcaption { font-size: 12px; color: ${colors.inkSoft}; }

.bar { flex-shrink: 0; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); background: ${colors.card}; border-top: 1px solid ${colors.tabBorder}; padding: 6px 8px 0; }
.bar button { height: 56px; border: 0; background: transparent; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; font-size: 11px; }
.bar button:active { background: ${colors.ground}; border-radius: ${radii.inset}px; }
`;
