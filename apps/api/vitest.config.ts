import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => {
  // The same SQL files `wrangler d1 migrations apply` uses; test/setup.ts applies them to the
  // test database before each test file.
  const migrations = await readD1Migrations('./migrations');
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc', environment: 'dev' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            // Secrets are not in wrangler.jsonc; tests get harmless fixed values.
            BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-0123',
            RESEND_API_KEY: 'test-resend-key',
            MAIL_FROM: 'HereAndThen <login@example.test>',
            R2_ACCESS_KEY_ID: 'test-access-key',
            R2_SECRET_ACCESS_KEY: 'test-secret-key',
            R2_ACCOUNT_ID: 'test-account',
            R2_BUCKET: 'hereandthen-photos-dev',
          },
        },
      }),
    ],
    test: { setupFiles: ['./test/setup.ts'] },
  };
});
