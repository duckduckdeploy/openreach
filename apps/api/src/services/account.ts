import { eq } from "drizzle-orm";
import { dataDb, db, schema } from "../db";

/** Whether anyone has an account yet. The website's free-tools user signs in with nothing, so it does not count. */
export async function hasAccounts(): Promise<boolean> {
  const rows = await db.select({ id: schema.account.id }).from(schema.account).limit(1);
  return rows.length > 0;
}

/** Everything a user has in the project database. Rows in the core database go with the user itself. */
export async function deleteUserData(userId: string) {
  await dataDb.transaction(async (tx) => {
    // Creators, leads, searches, monitors and mentions hang off the project and go with it.
    await tx.delete(schema.projects).where(eq(schema.projects.userId, userId));
    await tx.delete(schema.apiCache).where(eq(schema.apiCache.userId, userId));
  });
}
