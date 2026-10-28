// Types `exports.default` from `cloudflare:workers` as the worker's default export.
declare namespace Cloudflare {
  interface GlobalProps {
    mainModule: typeof import('../src/index');
  }
}
