// A stand-in for the API Worker behind the `API` service binding. It answers the public endpoints
// the pages call (docs/tech-stack.md 7.4) with the DTOs of test/fixtures.ts, by id:
//   blogs   b1 normal | xss hostile text | nocover no photos | baddoc invalid document
//           missing 404 | boom 500 | notjson 200 with a body that is not JSON
//   places  osm/node%2F123 normal (the query string it got is echoed in `subtitle`)
//           node%2F999 hostile text | node%2F404 404 | node%2F500 500
//           node%2F777 not cached: 404, but with a lat / lng / name hint it renders the hint
//           node%2F778 cached without a name
import { blogDto, placeDto, XSS } from './fixtures.ts';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function mockApi(request: Request): Response {
  const url = new URL(request.url);
  if (url.pathname === '/health') return json({ status: 'ok', environment: 'mock' });
  if (url.pathname === '/echo') {
    return json({
      path: url.pathname + url.search,
      acceptLanguage: request.headers.get('accept-language'),
      method: request.method,
    });
  }
  const blog = /^\/public\/blogs\/([^/]+)$/.exec(url.pathname);
  if (blog) return blogAnswer(blog[1] ?? '');
  const place = /^\/public\/places\/(osm|custom)\/([^/]+)$/.exec(url.pathname);
  if (place) return placeAnswer(place[2] ?? '', url.search, request.headers.get('accept-language'));
  return json({ error: 'not_found' }, 404);
}

function blogAnswer(id: string): Response {
  switch (id) {
    case 'b1':
      return json(blogDto());
    case 'xss':
      return json(blogDto({ title: `"><img src=x onerror=alert(1)>${XSS}`, authorName: XSS }));
    case 'nocover': {
      const dto = blogDto();
      return json({ ...dto, blog: { ...dto.blog, coverPhotoId: null, stops: [] }, photos: [] });
    }
    case 'baddoc':
      return json({ ...blogDto(), doc: { type: 'doc', content: [{ type: 'bogus' }] } });
    case 'boom':
      return json({ error: 'internal' }, 500);
    case 'notjson':
      return new Response('<html>oops</html>', { status: 200 });
    default:
      return json({ error: 'not_found' }, 404);
  }
}

function placeAnswer(providerId: string, search: string, acceptLanguage: string | null): Response {
  const echo = `${decodeURIComponent(providerId)}${search} lang=${acceptLanguage ?? ''}`;
  switch (providerId) {
    case 'node%2F123':
      return json(placeDto(echo, { withDevice: true }));
    case 'node%2F999':
      return json(placeDto(echo, { name: `${XSS}"'`, photos: [] }));
    case 'node%2F500':
      return json({ error: 'internal' }, 500);
    case 'node%2F777': {
      // What the real API does for a place it has no row for: only a hint makes a page.
      const hint = new URLSearchParams(search).get('name');
      return hint === null
        ? json({ error: 'not_found' }, 404)
        : json(placeDto(echo, { name: hint }));
    }
    case 'node%2F778':
      return json(placeDto(echo, { name: '' }));
    default:
      return json({ error: 'not_found' }, 404);
  }
}
