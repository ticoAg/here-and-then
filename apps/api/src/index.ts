import { Hono } from 'hono';

import { poi, type PoiBindings } from './poi/routes';

export type Bindings = PoiBindings & {
  ENVIRONMENT?: 'dev' | 'prod';
};

const app = new Hono<{ Bindings: Bindings }>();

app.get('/health', (c) => c.json({ status: 'ok', environment: c.env.ENVIRONMENT ?? 'unknown' }));

// POI proxy for the app (Photon behind a KV cache and a rate limit): docs/tech-stack.md 3.4.
app.route('/poi', poi);

export default app;
