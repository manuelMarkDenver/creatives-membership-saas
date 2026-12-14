/**
 * Refuses to continue unless DIRECT_URL points at a local database.
 * Runs BEFORE `prisma migrate reset` in npm run db:scenarios, so a production URL is never wiped.
 */
require('dotenv').config(); // backend/.env, the same file the Prisma CLI reads
const url = process.env.DIRECT_URL || '';
let host = '';
try {
  host = new URL(url).hostname;
} catch (_) {}
if (!['localhost', '127.0.0.1', '::1', 'postgres'].includes(host)) {
  console.error(`Refusing to reset "${host || 'unknown host'}": db:scenarios only wipes a local database.`);
  process.exit(1);
}
console.log(`Resetting local database on ${host}…`);
