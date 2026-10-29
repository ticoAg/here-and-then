/** Bindings of the Web Worker (see wrangler.jsonc). */
export type WebBindings = {
  /** The API Worker. Only its public, read-only endpoints are called. */
  API: Fetcher;
  ENVIRONMENT?: 'dev' | 'prod';
  /** Origin of this Worker, for canonical and Open Graph URLs; set once it has a domain. */
  PUBLIC_BASE_URL?: string;
};

export type WebEnv = { Bindings: WebBindings };
