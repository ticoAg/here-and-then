import { parsePlaceRef } from '@hereandthen/core';
import { Hono } from 'hono';

import type { WebEnv } from './env';
import { pickLang, strings } from './lang';
import { Layout, renderPage } from './layout';

// The public Web pages (docs/tech-stack.md 7.4): `/b/:id` a blog, `/p/:provider/:providerId` a
// place. Server-rendered with Hono JSX, no client framework and no client script. Data comes from
// the API Worker through the `API` service binding (src/api.ts). The two page routes are
// placeholders until the pages are built (#31).

export type { WebBindings, WebEnv } from './env';

export const app = new Hono<WebEnv>();

app.get('/health', (c) => c.json({ status: 'ok', environment: c.env.ENVIRONMENT ?? 'unknown' }));

/** A blog id as the app makes them (UUIDv7); anything else is not a blog. */
const BLOG_ID = /^[A-Za-z0-9_-]{1,64}$/;

app.get('/b/:id', (c) => {
  const lang = pickLang(c.req.header('accept-language'));
  const s = strings(lang);
  const id = c.req.param('id');
  if (!BLOG_ID.test(id)) return c.notFound();
  return renderPage(
    c,
    <Layout
      lang={lang}
      title={s.comingSoon}
      description={s.comingSoonBlog}
      path={`/b/${encodeURIComponent(id)}`}
      baseUrl={c.env.PUBLIC_BASE_URL}
      og={{ type: 'article' }}
      noindex
    >
      <h1>{s.comingSoon}</h1>
      <p class="muted">{s.comingSoonBlog}</p>
    </Layout>,
  );
});

// A provider id such as `node/123` has a slash: it is one percent-encoded segment (`node%2F123`),
// which Hono matches as a single parameter and decodes.
app.get('/p/:provider/:providerId', (c) => {
  const lang = pickLang(c.req.header('accept-language'));
  const s = strings(lang);
  const place = parsePlaceRef(c.req.param('provider'), c.req.param('providerId'));
  if (!place) return c.notFound();
  return renderPage(
    c,
    <Layout
      lang={lang}
      title={s.comingSoon}
      description={s.comingSoonPlace}
      path={`/p/${place.provider}/${encodeURIComponent(place.providerId)}`}
      baseUrl={c.env.PUBLIC_BASE_URL}
      noindex
    >
      <h1>{s.comingSoon}</h1>
      <p class="muted">{s.comingSoonPlace}</p>
    </Layout>,
  );
});

app.notFound((c) => {
  const lang = pickLang(c.req.header('accept-language'));
  const s = strings(lang);
  return renderPage(
    c,
    <Layout
      lang={lang}
      title={s.notFound}
      description={s.notFound}
      path={new URL(c.req.url).pathname}
      baseUrl={c.env.PUBLIC_BASE_URL}
      noindex
    >
      <h1>{s.notFound}</h1>
    </Layout>,
    404,
  );
});

export default app;
