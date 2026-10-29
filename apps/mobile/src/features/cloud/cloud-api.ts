import type {
  ReplicaQuality,
  SyncPhotoRow,
  SyncPullRequest,
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
} from '@hereandthen/core';

import { apiUrl } from '@/platform/app-config';
import { authProvider } from '@/platform/auth';

// The Worker's Cloud endpoints (apps/api/src/cloud). Nothing here knows about the database.

const TIMEOUT_MS = 30_000;

/** The server answered with an error status. `code` is its `{ error }` text when it sent one. */
export class CloudHttpError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(status: number, code: string | null) {
    super(code ? `${status} ${code}` : String(status));
    this.name = 'CloudHttpError';
    this.status = status;
    this.code = code;
  }
}

/** The server could not be reached (offline, timeout). */
export class CloudNetworkError extends Error {
  constructor(cause?: unknown) {
    super(cause instanceof Error ? cause.message : 'network');
    this.name = 'CloudNetworkError';
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      method: 'POST',
      headers: { ...(await authProvider.authHeaders()), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    throw new CloudNetworkError(error);
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    const failure = (await response.json().catch(() => null)) as { error?: unknown } | null;
    throw new CloudHttpError(
      response.status,
      typeof failure?.error === 'string' ? failure.error : null,
    );
  }
  return (await response.json()) as T;
}

export const pushRows = (request: SyncPushRequest) =>
  post<SyncPushResponse>('/cloud/sync/push', request);

export const pullRows = (request: SyncPullRequest) =>
  post<SyncPullResponse>('/cloud/sync/pull', request);

/** Where and how to PUT a replica (`POST /cloud/photos/:id/upload-url`). */
export type UploadTarget = {
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
  /** UTC ms. */
  expiresAt: number;
};

export const requestUploadUrl = (photoId: string, body: { bytes: number; contentType: string }) =>
  post<UploadTarget>(`/cloud/photos/${encodeURIComponent(photoId)}/upload-url`, body);

export const confirmReplica = (photoId: string, body: { quality: ReplicaQuality; bytes: number }) =>
  post<{ photo: SyncPhotoRow }>(`/cloud/photos/${encodeURIComponent(photoId)}/replica`, body);
