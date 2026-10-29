import { sql } from 'drizzle-orm';
import type { Db } from './index';
import { syncCounter } from './schema';

// `server_seq` is the pull cursor of the sync: every write of a photo or a privacy zone row gets
// the next number, so "rows after cursor N, ordered by server_seq" lists exactly what changed.
//
// Why a counter row: D1 has a single writer per database, and `db.batch([...])` runs its
// statements in order inside one transaction. Putting the bump and the writes that read its value
// in the same batch makes the numbers unique and increasing in commit order, so a reader can
// never see seq 10 and later see a row that committed with seq 9. `max(server_seq) + 1` would work
// too but needs a scan of both tables; the counter is one indexed row.
//
// Usage, one bump per row written (a pushed row gets its own number so a pull can page through a
// big push without splitting rows that share a number):
//
//   await db.batch([
//     bumpServerSeq(db),
//     db.insert(cloudPhotos).values({ ...row, serverSeq: currentServerSeq }).onConflictDoUpdate({...}),
//     bumpServerSeq(db),
//     ...
//   ]);

export const SERVER_SEQ = 'server_seq';

/** Adds one to the counter (creating it on first use). Put it right before the write that uses it. */
export function bumpServerSeq(db: Db) {
  return db
    .insert(syncCounter)
    .values({ name: SERVER_SEQ, value: 1 })
    .onConflictDoUpdate({
      target: syncCounter.name,
      set: { value: sql`${syncCounter.value} + 1` },
    });
}

/** The value `bumpServerSeq` just produced, as an expression for the `server_seq` column. */
export const currentServerSeq = sql<number>`(SELECT value FROM sync_counter WHERE name = 'server_seq')`;

/** The latest number handed out (0 before the first write). Use it as the cursor of an empty pull. */
export async function readServerSeq(db: Db): Promise<number> {
  const row = await db
    .select({ value: syncCounter.value })
    .from(syncCounter)
    .where(sql`${syncCounter.name} = ${SERVER_SEQ}`)
    .get();
  return row?.value ?? 0;
}
