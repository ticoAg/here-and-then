import type { WebBindings } from './env';

// The only way the pages reach data: the API Worker through the `API` service binding. The host
// of the URL is a placeholder (a service binding ignores it); the path is what the API routes on.

const API_ORIGIN = 'https://api.internal';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message = `API answered ${status}`,
  ) {
    super(message);
  }
}

/**
 * GETs a public endpoint of the API Worker and returns its JSON. Throws `ApiError` for any
 * non-2xx answer (a page turns 404 into its own not-found page). `acceptLanguage` is passed on so
 * place names come back in the visitor's language.
 */
export async function apiGet<T>(
  env: Pick<WebBindings, 'API'>,
  path: string,
  options: { acceptLanguage?: string | null } = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (options.acceptLanguage) headers['accept-language'] = options.acceptLanguage;
  const response = await env.API.fetch(`${API_ORIGIN}${path}`, { headers });
  if (!response.ok) throw new ApiError(response.status);
  return (await response.json()) as T;
}
