"use server";

import { eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { session, user } from "@/db/schema/auth";
import { requireAdmin, requireFacultyOrAdmin } from "@/lib/auth-access";

/**
 * Revokes all active login sessions for a target user so they can sign in again
 * (e.g., after a lab PC crash or shutdown).
 * Admins may reset any user; faculty may only reset student accounts.
 */
export async function resetUserSession(targetUserId: string): Promise<{
  success: boolean;
  clearedCount?: number;
  error?: string;
}> {
  try {
    const actorSession = await requireFacultyOrAdmin();

    const targetUser = await db.query.user.findFirst({
      where: eq(user.id, targetUserId),
      columns: { id: true, role: true },
    });

    if (!targetUser) {
      return { success: false, error: "User not found" };
    }

    const targetRole = targetUser.role ?? "student";
    if (actorSession.user.role !== "admin" && targetRole !== "student") {
      return {
        success: false,
        error: "Forbidden: faculty can only reset student sessions",
      };
    }

    const deleted = await db
      .delete(session)
      .where(eq(session.userId, targetUserId))
      .returning({ id: session.id });

    return { success: true, clearedCount: deleted.length };
  } catch (error) {
    console.error("[resetUserSession] Failed to reset session:", error);
    return { success: false, error: "Failed to reset user session" };
  }
}

/**
 * Admin-only action that clears all active login sessions across the platform
 * except the current admin's own session so they remain signed in.
 */
export async function resetAllSessions(): Promise<{
  success: boolean;
  clearedCount?: number;
  error?: string;
}> {
  const adminSession = await requireAdmin();

  try {
    const deleted = await db
      .delete(session)
      .where(ne(session.id, adminSession.session.id))
      .returning({ id: session.id });

    return { success: true, clearedCount: deleted.length };
  } catch (error) {
    console.error("[resetAllSessions] Failed to reset all sessions:", error);
    return { success: false, error: "Failed to reset all sessions" };
  }
}
