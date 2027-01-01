import { and, eq, isNull } from "drizzle-orm";
import { dataDb, db, schema } from "../db";

/** Whether anyone has an account yet. The website's free-tools user signs in with nothing, so it does not count. */
export async function hasAccounts(): Promise<boolean> {
  const rows = await db.select({ id: schema.account.id }).from(schema.account).limit(1);
  return rows.length > 0;
}

/** Cuts off everything that can act as the user without their password: API keys and connected apps. */
export async function revokeAccess(userId: string) {
  await db.transaction(async (tx) => {
    await tx.delete(schema.apiKeys).where(eq(schema.apiKeys.userId, userId));
    await tx.delete(schema.oauthCodes).where(eq(schema.oauthCodes.userId, userId));
    await tx.update(schema.oauthTokens).set({ revokedAt: new Date() }).where(and(eq(schema.oauthTokens.userId, userId), isNull(schema.oauthTokens.revokedAt)));
  });
}

/** Everything a user has in the project database. Rows in the core database go with the user itself. */
export async function deleteUserData(userId: string) {
  await dataDb.transaction(async (tx) => {
    // Creators, leads, searches, monitors and mentions hang off the project and go with it.
    await tx.delete(schema.projects).where(eq(schema.projects.userId, userId));
    await tx.delete(schema.projectMembers).where(eq(schema.projectMembers.userId, userId));
    await tx.delete(schema.apiCache).where(eq(schema.apiCache.userId, userId));
    await tx.delete(schema.reportBrands).where(eq(schema.reportBrands.userId, userId));
  });
}
