// Types `exports.default` from `cloudflare:workers` as the worker's default export, and `env`
// with the Worker's bindings plus the migrations the test setup applies.
import type { D1Migration } from '@cloudflare/vitest-plugin';

import type { Bindings } from '../src/index';

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import('../src/index');
    }
    interface Env extends Bindings {
      /** Read by vitest.config.ts from ./migrations, applied by test/setup.ts. */
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
