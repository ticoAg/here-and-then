// Types `exports.default` from `cloudflare:workers` as the worker's default export, and `env`
// with the Worker's bindings.
import type { WebBindings } from '../src/env';

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import('../src/index');
    }
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface Env extends WebBindings {}
  }
}
