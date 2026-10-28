import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';

// The drivers differ only in result type and schema, so the helpers accept any of them.
export type Mode = 'sync' | 'async';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnySqliteDb<M extends Mode> = BaseSQLiteDatabase<M, any, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SyncSqliteDb = BaseSQLiteDatabase<'sync', any, any>;

/** SQLite allows 999 bound variables per statement on older builds; stay well below it. */
export const SQL_IN_CHUNK = 400;

export function chunked<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
