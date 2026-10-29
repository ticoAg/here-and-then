// The page styles, inline in every page (no asset pipeline, no client script). The colors are the
// design tokens of the app (apps/mobile/src/ui/theme.ts); the `hat-*` rules style the HTML that
// `renderHtml` of @hereandthen/blog-schema produces. Light theme only, like the app.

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
