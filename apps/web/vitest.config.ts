import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

import { mockApi } from './test/mock-api.ts';

export default defineConfig({
  // The first request of a test file starts the Worker; with the other workspaces' tests running
  // beside it that can take longer than the default 5 s.
  test: { testTimeout: 30_000 },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc', environment: 'dev' },
      miniflare: {
        // The API Worker is not running in tests: `API` answers from test/mock-api.ts.
        serviceBindings: { API: mockApi },
        // Where the browser would load photos from (the wrangler value is empty until the API has a domain).
        bindings: { API_PUBLIC_URL: 'https://api.test' },
      },
    }),
  ],
});
