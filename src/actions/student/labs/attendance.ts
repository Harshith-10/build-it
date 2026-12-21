"use server";

import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db";
import { exerciseAttendance } from "@/db/schema/labs";
import { auth } from "@/lib/auth";

/**
 * Called by the student IDE shell every 30 seconds.
 * Returns whether the student is locked out of this exercise due to attendance.
 */
export async function checkAttendanceStatus(
  exerciseId: string
): Promise<{ locked: boolean; unauthenticated?: boolean }> {
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session?.user) {
      return { locked: false, unauthenticated: true };
    }

    const record = await db.query.exerciseAttendance.findFirst({
      where: and(
        eq(exerciseAttendance.exerciseId, exerciseId),
        eq(exerciseAttendance.userId, session.user.id),
      ),
      columns: { present: true },
    });

    // If student has an explicit attendance record marked absent, lock out immediately
    if (record && !record.present) {
      return { locked: true };
    }
    return { locked: false };
  } catch {
    return { locked: false };
  }
}
