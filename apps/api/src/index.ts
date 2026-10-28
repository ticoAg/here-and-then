import { Hono } from 'hono';

export type Bindings = {
  ENVIRONMENT?: 'dev' | 'prod';
};

const app = new Hono<{ Bindings: Bindings }>();

app.get('/health', (c) => c.json({ status: 'ok', environment: c.env.ENVIRONMENT ?? 'unknown' }));

export default app;
