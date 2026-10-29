import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

import { mockApi } from './test/mock-api.ts';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc', environment: 'dev' },
      miniflare: {
        // The API Worker is not running in tests: `API` answers from test/mock-api.ts.
        serviceBindings: { API: mockApi },
      },
    }),
  ],
});
