import { exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

describe('GET /health', () => {
  it('returns ok and the environment name', async () => {
    const res = await exports.default.fetch(new Request('http://example.com/health'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', environment: 'dev' });
  });

  it('returns 404 for unknown routes', async () => {
    const res = await exports.default.fetch(new Request('http://example.com/nope'));
    expect(res.status).toBe(404);
  });
});
