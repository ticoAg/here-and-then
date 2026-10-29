import {
  parsePlaceRef,
  parsePublicPlaceQuery,
  publicBlogPath,
  publicPlacePath,
  publicPlaceQueryString,
  type PublicBlogDto,
  type PublicPlaceDto,
  type PublicPlaceQuery,
} from '@hereandthen/core';
import { validateDoc } from '@hereandthen/blog-schema';
import { Hono, type Context } from 'hono';

import { ApiError, apiGet } from './api';
import type { WebEnv } from './env';
import { apiPublicOrigin } from './images';
import { pickLang, type WebLang } from './lang';
import { renderPage } from './layout';
import { BlogPage } from './pages/blog';
import { ErrorPage, HomePage, type ErrorKind } from './pages/error';
import { PlacePage } from './pages/place';
import { securityHeaders } from './security';
import { strings } from './lang';

// The public Web pages (docs/tech-stack.md 7.4): `/b/:id` a blog, `/p/:provider/:providerId` a
// place. Server-rendered with Hono JSX, no client framework and no client script. Data comes from
// the API Worker through the `API` service binding (src/api.ts), which enforces the public rules;
// the pages only render what they are given.

export type { WebBindings, WebEnv } from './env';

export const app = new Hono<WebEnv>();

app.use('*', securityHeaders);

app.get('/health', (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json({ status: 'ok', environment: c.env.ENVIRONMENT ?? 'unknown' });
});

const langOf = (c: Context<WebEnv>): WebLang => pickLang(c.req.header('accept-language'));

/** A blog id as the app makes them (UUIDv7); anything else is not a blog. */
const BLOG_ID = /^[A-Za-z0-9_-]{1,64}$/;

function errorResponse(c: Context<WebEnv>, kind: ErrorKind) {
  return renderPage(
    c,
    <ErrorPage
      lang={langOf(c)}
      kind={kind}
      path={new URL(c.req.url).pathname}
      baseUrl={c.env.PUBLIC_BASE_URL}
    />,
    kind === 'notFound' ? 404 : 502,
  );
}

/** The API answering 404 (or 400, for an id it cannot read) is "not there"; anything else is a failure on our side. */
function failureKind(error: unknown): ErrorKind {
  return error instanceof ApiError && (error.status === 404 || error.status === 400)
    ? 'notFound'
    : 'badGateway';
}

app.get('/', (c) => renderPage(c, <HomePage lang={langOf(c)} baseUrl={c.env.PUBLIC_BASE_URL} />));

app.get('/b/:id', async (c) => {
  const id = c.req.param('id');
  if (!BLOG_ID.test(id)) return errorResponse(c, 'notFound');
  const lang = langOf(c);
  let dto: PublicBlogDto;
  try {
    dto = await apiGet<PublicBlogDto>(c.env, publicBlogPath(id), {
      acceptLanguage: c.req.header('accept-language'),
    });
  } catch (error) {
    return errorResponse(c, failureKind(error));
  }
  // The document comes from another Worker: check it before it is rendered.
  const checked = validateDoc(dto.doc);
  if (!checked.ok) return errorResponse(c, 'badGateway');
  return renderPage(
    c,
    <BlogPage
      lang={lang}
      s={strings(lang)}
      dto={dto}
      doc={checked.doc}
      imageOrigin={apiPublicOrigin(c.env)}
      baseUrl={c.env.PUBLIC_BASE_URL}
    />,
  );
});

// A provider id such as `node/123` has a slash: it is one percent-encoded segment (`node%2F123`),
// which Hono matches as a single parameter and decodes.
app.get('/p/:provider/:providerId', async (c) => {
  const place = parsePlaceRef(c.req.param('provider'), c.req.param('providerId'));
  if (!place) return errorResponse(c, 'notFound');
  const lang = langOf(c);
  // `range`, `slot` and the page cursor go on to the API; an invalid query is ignored rather than
  // turned into an error page, so a mistyped link still shows the place. The `lat` / `lng` /
  // `name` hint of the link is NOT forwarded: it is anyone's text, and this page would print it
  // as the title and the Open Graph card of a place the API does not know. A place that is not
  // in the API's cache is the 404 page.
  const parsed = parsePublicPlaceQuery(new URL(c.req.url).searchParams);
  const query: PublicPlaceQuery = { range: parsed?.range ?? 'all', slot: parsed?.slot ?? null };
  if (parsed?.limit !== undefined) query.limit = parsed.limit;
  if (parsed?.cursor !== undefined) query.cursor = parsed.cursor;
  let dto: PublicPlaceDto;
  try {
    dto = await apiGet<PublicPlaceDto>(
      c.env,
      `${publicPlacePath(place.provider, place.providerId)}?${publicPlaceQueryString(query)}`,
      { acceptLanguage: c.req.header('accept-language') },
    );
  } catch (error) {
    return errorResponse(c, failureKind(error));
  }
  return renderPage(
    c,
    <PlacePage
      lang={lang}
      s={strings(lang)}
      dto={dto}
      query={query}
      imageOrigin={apiPublicOrigin(c.env)}
      baseUrl={c.env.PUBLIC_BASE_URL}
    />,
  );
});

app.notFound((c) => errorResponse(c, 'notFound'));

// A page that throws (an answer of the API that is not what the contract says) is a failure of
// the upstream, not a 500 with a stack trace.
app.onError((error, c) => {
  console.error('page failed', error instanceof Error ? error.message : String(error));
  return errorResponse(c, 'badGateway');
});

export default app;
