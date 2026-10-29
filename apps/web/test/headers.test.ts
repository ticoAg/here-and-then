import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import app from '../src/index';
import { apiPublicOrigin } from '../src/images';
import { contentSecurityPolicy } from '../src/security';

const get = (path: string, headers: Record<string, string> = {}) =>
  exports.default.fetch(new Request(`http://web.test${path}`, { headers }));

const PATHS = ['/b/b1', '/p/osm/node%2F123', '/b/missing', '/b/boom', '/nope', '/', '/health'];

describe('security headers', () => {
  it('are on every answer: pages, 404, 502 and health', async () => {
    for (const path of PATHS) {
      const res = await get(path);
      expect(res.headers.get('x-content-type-options'), path).toBe('nosniff');
      expect(res.headers.get('referrer-policy'), path).toBe('strict-origin-when-cross-origin');
      expect(res.headers.get('x-frame-options'), path).toBe('DENY');
      expect(res.headers.get('content-security-policy'), path).toContain("default-src 'none'");
      expect(res.headers.get('vary'), path).toContain('Accept-Language');
    }
  });

  it('has a Content-Security-Policy without scripts, with images from self and the API origin', async () => {
    const csp = (await get('/b/b1')).headers.get('content-security-policy') ?? '';
    expect(csp).toContain("script-src 'none'");
    expect(csp).toContain("img-src 'self' https://api.test;");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
  });

  it('names the inline stylesheet by its hash, and the hash matches what the page sends', async () => {
    const res = await get('/b/b1');
    const csp = res.headers.get('content-security-policy') ?? '';
    const html = await res.text();
    const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
    expect(css.length).toBeGreaterThan(500);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(css));
    const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
    expect(csp).toContain(`style-src 'sha256-${hash}'`);
    // no inline style attributes or scripts that the policy would block
    expect(html).not.toMatch(/ style="/);
    expect(html).not.toContain('<script');
    expect(html).not.toMatch(/ on[a-z]+=/);
  });

  it('only allows an http(s) origin for images', async () => {
    expect(apiPublicOrigin({ API_PUBLIC_URL: 'https://api.example.com/some/path' })).toBe(
      'https://api.example.com',
    );
    expect(apiPublicOrigin({ API_PUBLIC_URL: 'javascript:alert(1)' })).toBeNull();
    expect(apiPublicOrigin({ API_PUBLIC_URL: 'not a url' })).toBeNull();
    expect(apiPublicOrigin({ API_PUBLIC_URL: '' })).toBeNull();
    expect(apiPublicOrigin({})).toBeNull();
    expect(await contentSecurityPolicy(null)).toContain("img-src 'self';");
  });

  it('follows the configured API origin', async () => {
    const res = await app.request(
      '/b/b1',
      {},
      { ...env, API_PUBLIC_URL: 'https://img.example.org/' },
    );
    expect(res.headers.get('content-security-policy')).toContain(
      "img-src 'self' https://img.example.org;",
    );
    expect(await res.text()).toContain(
      'src="https://img.example.org/public/photos/p1/image?variant=display"',
    );
  });
});

describe('cache policy', () => {
  it('keeps pages short-lived, so withdrawn content disappears within minutes', async () => {
    // 60 s for a page, against 600 s for the public images (docs/tech-stack.md 7.3)
    expect((await get('/b/b1')).headers.get('cache-control')).toBe('public, max-age=60');
    expect((await get('/p/osm/node%2F123')).headers.get('cache-control')).toBe(
      'public, max-age=60',
    );
    expect((await get('/b/missing')).headers.get('cache-control')).toBe('public, max-age=30');
    expect((await get('/nope')).headers.get('cache-control')).toBe('public, max-age=30');
    expect((await get('/b/boom')).headers.get('cache-control')).toBe('no-store');
    expect((await get('/health')).headers.get('cache-control')).toBe('no-store');
  });
});
