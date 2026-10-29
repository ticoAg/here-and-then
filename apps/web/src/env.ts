/** Bindings of the Web Worker (see wrangler.jsonc). */
export type WebBindings = {
  /** The API Worker. Only its public, read-only endpoints are called. */
  API: Fetcher;
  ENVIRONMENT?: 'dev' | 'prod';
  /** Origin of this Worker, for canonical and Open Graph URLs; set once it has a domain. */
  PUBLIC_BASE_URL?: string;
  /**
   * Public origin of the API Worker (`https://api.example.com`). Photos are `<img>`s that the
   * visitor's browser loads from the API's `/public/photos/:id/image` route, so this must be an
   * address the browser can reach (the service binding is not). Without it the pages render
   * without photos. It is also the only image origin the Content-Security-Policy allows.
   */
  API_PUBLIC_URL?: string;
};

export type WebEnv = { Bindings: WebBindings };
