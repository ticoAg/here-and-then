import { defineConfig } from 'drizzle-kit';

// `pnpm --filter @hereandthen/api generate` writes plain SQL files into ./migrations, which is
// where `wrangler d1 migrations apply` (and the tests' `readD1Migrations`) read them from.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './migrations',
});
