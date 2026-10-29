// A stand-in for the API Worker behind the `API` service binding. Add the public endpoints the
// pages call (docs/tech-stack.md 7.4) as the pages need them.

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
  return json({ error: 'not_found' }, 404);
}
