#!/usr/bin/env node
// Makes invite codes for the closed beta (docs/tech-stack.md 7.3). It only prints: the codes go to
// stderr for you to hand out, the SQL to stdout for `wrangler d1 execute`. Nothing touches D1 here.
//
//   node apps/api/scripts/create-invites.mjs [--count 3] [--max-uses 1] [--expires-days 30] \
//     [--note "for Ann"] > invites.sql
//   pnpm --filter @hereandthen/api exec wrangler d1 execute DB --env prod --remote --file invites.sql
//
// Add `--local` instead of `--remote` to try it against `wrangler dev`'s local database.
import { randomInt } from 'node:crypto';
import { parseArgs } from 'node:util';

// No 0/O/1/I: codes are read from a message and typed by hand. The app upper-cases the input and
// ignores spaces, dashes and underscores (normalizeInviteCode), so the dash below is only for reading.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LENGTH = 8;

const { values } = parseArgs({
  options: {
    count: { type: 'string', default: '1' },
    'max-uses': { type: 'string', default: '1' },
    'expires-days': { type: 'string' },
    note: { type: 'string', default: '' },
  },
});

const positive = (name, raw) => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    console.error(`--${name} must be a positive integer`);
    process.exit(1);
  }
  return n;
};
const count = positive('count', values.count);
const maxUses = positive('max-uses', values['max-uses']);
const now = Date.now();
const expiresAt =
  values['expires-days'] === undefined
    ? 'NULL'
    : String(now + positive('expires-days', values['expires-days']) * 86_400_000);
const note = `'${values.note.replaceAll("'", "''")}'`;

for (let i = 0; i < count; i++) {
  let code = '';
  for (let j = 0; j < LENGTH; j++) code += ALPHABET[randomInt(ALPHABET.length)];
  console.error(`${code.slice(0, 4)}-${code.slice(4)}`);
  console.log(
    `INSERT INTO invite_codes (code, note, max_uses, used_count, expires_at, created_at) ` +
      `VALUES ('${code}', ${note}, ${maxUses}, 0, ${expiresAt}, ${now});`,
  );
}
