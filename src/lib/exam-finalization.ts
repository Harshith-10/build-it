import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  examAssignments,
  examGroups,
  exams,
  userGroupMembers,
} from "@/db/schema";
import {
  getExpiredAssignmentCompletedAt,
  getLatestEffectiveEndTime,
} from "@/lib/exam";

/**
 * Lazily transitions expired `in_progress` exam assignments to `completed`.
 *
 * Uses each assignment's own `startedAt + durationMinutes + graceMs` deadline
 * (matching `buildExamTimingSnapshot`), with per-group `exam_groups.endTime` /
 * `exams.endTime` fallback when `startedAt` is null. Updates are guarded by
 * `status = 'in_progress'` so concurrent student submissions are never overwritten.
 */
export async function finalizeExpiredExamAssignments(
  examId: string,
  now: Date = new Date(),
  userIds?: string[],
): Promise<number> {
  if (userIds && userIds.length === 0) {
    return 0;
  }

  try {
    const exam = await db.query.exams.findFirst({
      where: eq(exams.id, examId),
      columns: {
        id: true,
        durationMinutes: true,
        endTime: true,
      },
    });

    if (!exam) {
      return 0;
    }

    const inProgressRows = await db
      .select({
        id: examAssignments.id,
        userId: examAssignments.userId,
        startedAt: examAssignments.startedAt,
      })
      .from(examAssignments)
      .where(
        and(
          eq(examAssignments.examId, examId),
          eq(examAssignments.status, "in_progress"),
          userIds ? inArray(examAssignments.userId, userIds) : undefined,
        ),
      );

    if (inProgressRows.length === 0) {
      return 0;
    }

    const missingStartUserIds = inProgressRows
      .filter((row) => !row.startedAt)
      .map((row) => row.userId);

    // Only query group slot overrides when at least one row lacks `startedAt`.
    const userSlotEndTimes = new Map<string, Array<Date | null>>();
    if (missingStartUserIds.length > 0) {
      const [slots, memberships] = await Promise.all([
        db.query.examGroups.findMany({
          where: eq(examGroups.examId, examId),
          columns: { groupId: true, endTime: true },
        }),
        db.query.userGroupMembers.findMany({
          where: inArray(userGroupMembers.userId, missingStartUserIds),
          columns: { userId: true, groupId: true },
        }),
      ]);

      const slotEndByGroup = new Map<string, Date | null>(
        slots.map((slot) => [slot.groupId, slot.endTime]),
      );

      for (const membership of memberships) {
        if (!slotEndByGroup.has(membership.groupId)) continue;
        const list = userSlotEndTimes.get(membership.userId) ?? [];
        list.push(slotEndByGroup.get(membership.groupId) ?? null);
        userSlotEndTimes.set(membership.userId, list);
      }
    }

    const updates: Array<{ id: string; completedAt: Date }> = [];
    for (const row of inProgressRows) {
      const fallbackEndTime = row.startedAt
        ? exam.endTime
        : getLatestEffectiveEndTime(
            exam.endTime,
            userSlotEndTimes.get(row.userId) ?? [],
          );

      const completedAt = getExpiredAssignmentCompletedAt({
        startedAt: row.startedAt,
        durationMinutes: exam.durationMinutes,
        fallbackEndTime,
        now,
      });

      if (completedAt) {
        updates.push({ id: row.id, completedAt });
      }
    }

    if (updates.length === 0) {
      return 0;
    }

    const results = await Promise.all(
      updates.map(({ id, completedAt }) =>
        db
          .update(examAssignments)
          .set({
            status: "completed",
            completedAt,
          })
          .where(
            and(
              eq(examAssignments.id, id),
              eq(examAssignments.status, "in_progress"),
            ),
          )
          .returning({ id: examAssignments.id }),
      ),
    );

    return results.reduce((count, rows) => count + rows.length, 0);
  } catch (error) {
    console.error("Failed to finalize expired exam assignments:", error);
    return 0;
  }
}
