import { and, gt, inArray } from "drizzle-orm";
import { db } from "@/db";
import { session } from "@/db/schema/auth";

/**
 * Returns the subset of `userIds` that currently have at least one
 * non-expired session row in the database.
 */
export async function getActiveSessionUserIds(
  userIds: string[],
): Promise<Set<string>> {
  if (userIds.length === 0) {
    return new Set();
  }

  const now = new Date();
  const activeRows = await db
    .selectDistinct({ userId: session.userId })
    .from(session)
    .where(and(inArray(session.userId, userIds), gt(session.expiresAt, now)));

  return new Set(activeRows.map((row) => row.userId));
}
