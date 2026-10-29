import { drizzle } from 'drizzle-orm/d1';
import * as schema from './schema';

export * from './schema';

/** The drizzle client for the `DB` binding. Cheap to create: make one per request. */
export function createDb(d1: D1Database) {
  return drizzle(d1, { schema });
}

export type Db = ReturnType<typeof createDb>;
export * from './public-columns';
export * from './seq';
