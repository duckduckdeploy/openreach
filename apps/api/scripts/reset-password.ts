/**
 * Prints a link that sets a new password for an account. For installs without email (SMTP_URL):
 *
 *   docker compose exec api node_modules/.bin/tsx scripts/reset-password.ts you@example.com
 *   pnpm --filter @openreach/api reset-password you@example.com
 */
import { dataPool, pool } from "../src/db";
import { createResetLink } from "../src/lib/auth";

const email = process.argv[2];
if (!email) {
  console.error("Usage: reset-password <email>");
  process.exit(1);
}
try {
  console.log(`Open this link within an hour to set a new password:\n\n${await createResetLink(email)}\n`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await Promise.all([pool.end(), dataPool.end()]);
}
