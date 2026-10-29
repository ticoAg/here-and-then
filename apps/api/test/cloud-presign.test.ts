import { describe, expect, it } from 'vitest';

import { presignReplicaPut, presignUrl, r2CredentialsOf } from '../src/cloud/presign';

describe('presignUrl', () => {
  it('matches the example of the AWS documentation (GET, query-string SigV4)', async () => {
    // https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
    const url = await presignUrl({
      method: 'GET',
      host: 'examplebucket.s3.amazonaws.com',
      path: '/test.txt',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      service: 's3',
      now: new Date('2013-05-24T00:00:00Z'),
      expiresInSeconds: 86400,
    });
    expect(url).toBe(
      'https://examplebucket.s3.amazonaws.com/test.txt?' +
        'X-Amz-Algorithm=AWS4-HMAC-SHA256' +
        '&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request' +
        '&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host' +
        '&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    );
  });

  it('changes the signature with the method and the key', async () => {
    const creds = {
      R2_ACCESS_KEY_ID: 'ak',
      R2_SECRET_ACCESS_KEY: 'sk',
      R2_ACCOUNT_ID: 'acct',
      R2_BUCKET: 'bucket',
    };
    const now = new Date('2026-10-29T10:00:00Z');
    const a = await presignReplicaPut(creds, 'user/photo-1', now, 900);
    const b = await presignReplicaPut(creds, 'user/photo-2', now, 900);
    expect(a).toContain('https://acct.r2.cloudflarestorage.com/bucket/user/photo-1?');
    expect(a).toContain('X-Amz-Credential=ak%2F20261029%2Fauto%2Fs3%2Faws4_request');
    expect(a.split('X-Amz-Signature=')[1]).not.toBe(b.split('X-Amz-Signature=')[1]);
  });
});

describe('r2CredentialsOf', () => {
  it('needs all four secrets to be non-empty', () => {
    const all = {
      R2_ACCESS_KEY_ID: 'a',
      R2_SECRET_ACCESS_KEY: 'b',
      R2_ACCOUNT_ID: 'c',
      R2_BUCKET: 'd',
    };
    expect(r2CredentialsOf(all)).toEqual(all);
    expect(r2CredentialsOf({ ...all, R2_BUCKET: '' })).toBeNull();
    expect(r2CredentialsOf({ ...all, R2_ACCESS_KEY_ID: undefined })).toBeNull();
    expect(r2CredentialsOf({})).toBeNull();
  });
});
