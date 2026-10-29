import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { ApiError, apiGet } from '../src/api';
import { pickLang } from '../src/lang';

describe('apiGet through the API service binding', () => {
  it('calls the API with the path and passes the language on', async () => {
    const data = await apiGet<{ path: string; acceptLanguage: string | null; method: string }>(
      env,
      '/echo?x=1',
      { acceptLanguage: 'ja' },
    );
    expect(data).toEqual({ path: '/echo?x=1', acceptLanguage: 'ja', method: 'GET' });
  });

  it('throws ApiError with the status for an error answer', async () => {
    await expect(apiGet(env, '/public/blogs/missing')).rejects.toMatchObject({
      constructor: ApiError,
      status: 404,
    });
  });
});

describe('pickLang', () => {
  it('maps Accept-Language to the supported languages', () => {
    expect(pickLang(null)).toBe('en');
    expect(pickLang('')).toBe('en');
    expect(pickLang('fr-FR,fr;q=0.9')).toBe('en');
    expect(pickLang('zh-TW')).toBe('zh-Hans');
    expect(pickLang('ja-JP,ja;q=0.9,en;q=0.8')).toBe('ja');
    expect(pickLang('en;q=0.5,ja;q=0.9')).toBe('ja');
    expect(pickLang('de;q=0.3,zh-Hans;q=0.2')).toBe('zh-Hans');
    expect(pickLang('ja;q=0')).toBe('en');
    expect(pickLang('*')).toBe('en');
  });
});
