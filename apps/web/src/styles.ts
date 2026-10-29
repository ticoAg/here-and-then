// The page styles, inline in every page (no asset pipeline, no client script). The colors are the
// design tokens of the app (apps/mobile/src/ui/theme.ts); the `hat-*` rules style the HTML that
// `renderHtml` of @hereandthen/blog-schema produces. Light by default, dark when the visitor prefers it.

export const PAGE_CSS = `
:root {
  --ground: #f3f4f1;
  --ink: #131714;
  --card: #ffffff;
  --surface2: #e8ebe4;
  --ink-soft: #3d4540;
  --muted: #5b635e;
  --border: #c9cec8;
  --border-soft: #dde0db;
  --accent: #ea580c;
  --link: #c2410c;
  --radius: 16px;
  --mono: ui-monospace, 'IBM Plex Mono', SFMono-Regular, Menlo, monospace;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root {
    --ground: #101311;
    --ink: #eef0ec;
    --card: #1a1e1b;
    --surface2: #252a26;
    --ink-soft: #cfd4cd;
    --muted: #9aa39c;
    --border: #3a403b;
    --border-soft: #2b312c;
    --accent: #f97316;
    --link: #fb923c;
  }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--ground);
  color: var(--ink);
  font: 16px/1.7 system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', 'PingFang SC', 'Hiragino Sans', sans-serif;
}
a { color: var(--link); }
.page { max-width: 720px; margin: 0 auto; padding: 0 16px 48px; }
.site-header { display: flex; align-items: center; justify-content: space-between; padding: 16px 0; }
.site-header .brand { font-weight: 700; color: var(--ink); text-decoration: none; letter-spacing: 0.2px; }
.card { background: var(--card); border: 1px solid var(--border-soft); border-radius: var(--radius); padding: 20px; }
.muted { color: var(--muted); }
.mono { font-family: var(--mono); }
h1 { font-size: 28px; line-height: 1.3; margin: 8px 0 12px; }

a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
.lead { color: var(--ink-soft); }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(72px, 1fr)); gap: 8px; margin: 16px 0; padding: 12px; border-radius: 14px; background: var(--card); border: 1px solid var(--border-soft); }
.stat { display: flex; flex-direction: column; gap: 2px; }
.stat-value { font-family: var(--mono); font-size: 18px; font-weight: 500; }
.stat-label { font-size: 12px; color: var(--muted); }
.cover { margin: 0 -16px; }
.cover img { display: block; width: 100%; height: auto; max-height: 420px; aspect-ratio: 16 / 9; object-fit: cover; background: var(--surface2); }
@media (min-width: 752px) { .cover { margin: 0; } .cover img { border-radius: var(--radius); } }
.byline { display: flex; align-items: center; gap: 10px; margin: 8px 0 0; }
.avatar { flex: none; width: 40px; height: 40px; border-radius: 50%; background: #9db59a; color: #131714; font-weight: 700; display: flex; align-items: center; justify-content: center; }
.byline-text { display: flex; flex-direction: column; min-width: 0; }
.byline-name { font-size: 14px; font-weight: 700; }
.byline-meta { font-size: 12px; color: var(--muted); }
.route-card { margin: 16px 0; }
.route-card svg { display: block; width: 100%; height: auto; border-radius: var(--radius); }
.stops { margin: 12px 0 0; padding: 0; list-style: none; }
.stops li { display: flex; align-items: baseline; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--border-soft); font-size: 14px; }
.stop-n { flex: none; width: 22px; height: 22px; border-radius: 50%; background: var(--ink); color: var(--ground); font-family: var(--mono); font-size: 11px; display: inline-flex; align-items: center; justify-content: center; }
.stop-meta { margin-left: auto; font-size: 12px; color: var(--muted); }
h2.section { font-size: 16px; margin: 28px 0 8px; }
.app-hint { margin: 32px 0 0; padding: 14px 16px; border-radius: 12px; background: var(--surface2); color: var(--ink-soft); font-size: 14px; }
.error-page { padding: 48px 0; text-align: center; }

/* Place page. */
.place-head { margin-top: 8px; }
.place-kind { margin: 0; font-size: 13px; color: var(--muted); }
.rose { margin: 12px 0 0; }
.rose svg { display: block; width: 100%; max-width: 260px; height: auto; margin: 0 auto; }
.rose figcaption { margin-top: 6px; font-size: 13px; color: var(--ink-soft); text-align: center; }
.rose-ring { fill: none; stroke: var(--border); stroke-width: 1; }
.rose-spoke { stroke: var(--border-soft); stroke-width: 1; }
.rose-wedge { fill: var(--accent); }
.rose-label { fill: var(--muted); font-size: 12px; font-family: system-ui, sans-serif; }
.rose-dot { fill: var(--ink); stroke: var(--card); stroke-width: 2; }
.filters { display: flex; flex-direction: column; gap: 8px; margin: 20px 0 8px; }
.seg { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; }
.seg a { display: inline-block; padding: 5px 12px; border-radius: 999px; border: 1px solid var(--border); color: var(--ink); text-decoration: none; font-size: 13px; }
.seg a[aria-current='true'] { background: var(--ink); color: var(--ground); border-color: var(--ink); }
.photo-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; margin: 12px 0; padding: 0; list-style: none; }
@media (min-width: 560px) { .photo-grid { grid-template-columns: repeat(4, 1fr); } }
.photo-grid figure { position: relative; margin: 0; }
.photo-grid img { display: block; width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 8px; background: var(--surface2); }
.photo-grid figcaption { position: absolute; left: 5px; bottom: 5px; right: 5px; display: flex; flex-direction: column; gap: 1px; align-items: flex-start; font-family: var(--mono); font-size: 10px; line-height: 1.3; }
.photo-grid figcaption span { padding: 1px 4px; border-radius: 4px; background: rgba(19, 23, 20, 0.72); color: #fff; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.more { display: inline-block; margin: 4px 0 8px; }
.list { margin: 0; padding: 0 14px; list-style: none; background: var(--card); border: 1px solid var(--border-soft); border-radius: var(--radius); }
.list li { border-bottom: 1px solid var(--border-soft); }
.list li:last-child { border-bottom: 0; }
.list a { display: flex; align-items: baseline; gap: 12px; padding: 12px 0; color: var(--ink); text-decoration: none; }
.list .grow { flex: 1; min-width: 0; }
.list .title { font-weight: 600; }
.list .sub { display: block; font-size: 12px; color: var(--muted); }
.list .end { font-family: var(--mono); font-size: 12px; color: var(--ink-soft); white-space: nowrap; }

/* Blog body: the output of renderHtml(). */
.hat-blog { margin-top: 16px; }
.hat-day { margin: 32px 0; }
.hat-day h2 { font-size: 20px; line-height: 1.4; margin: 0 0 12px; }
.hat-day-no { color: var(--accent); font-family: var(--mono); font-size: 14px; margin-right: 8px; }
.hat-blog p { margin: 0 0 14px; color: var(--ink-soft); }
.hat-blog h3, .hat-blog h4 { margin: 20px 0 8px; }
.hat-photo { margin: 16px 0; }
.hat-photo img, .hat-grid img, .hat-route img { display: block; width: 100%; height: auto; border-radius: 12px; background: var(--surface2); }
.hat-photo figcaption { margin-top: 6px; font-size: 13px; color: var(--muted); }
.hat-grid { display: grid; gap: 6px; margin: 16px 0; }
.hat-grid-2, .hat-grid-4 { grid-template-columns: repeat(2, 1fr); }
.hat-grid-3, .hat-grid-5, .hat-grid-6, .hat-grid-7, .hat-grid-8, .hat-grid-9 { grid-template-columns: repeat(3, 1fr); }
.hat-grid img { aspect-ratio: 1; object-fit: cover; border-radius: 8px; }
.hat-poi { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin: 14px 0; padding: 10px 14px; background: var(--card); border: 1px solid var(--border-soft); border-radius: 12px; }
.hat-poi-name { font-weight: 600; }
.hat-poi-meta { font-size: 13px; color: var(--muted); }
.hat-on-site { border-color: var(--accent); }
.hat-route { margin: 16px 0; }
.hat-route svg { display: block; width: 100%; height: auto; border-radius: 12px; }
.hat-quote { margin: 16px 0; padding: 4px 0 4px 16px; border-left: 3px solid var(--accent); }
.hat-quote p { margin: 0 0 4px; font-style: italic; }
.hat-quote footer { font-size: 13px; color: var(--muted); }
`;
