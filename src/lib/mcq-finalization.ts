import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { userGroupMembers } from "@/db/schema/groups";
import {
  mcqAttemptAnswers,
  mcqAttempts,
  mcqExamGroups,
  mcqExams,
  mcqQuestions,
} from "@/db/schema/mcq";
import { getLatestEffectiveEndTime } from "@/lib/exam";
import {
  getExpiredMcqAttemptCompletedAt,
  normalizeMcqSelectedOptions,
  resolveCorrectOptions,
  scoreMcqQuestion,
} from "@/lib/mcq";

/**
 * Lazily grades and finalizes expired `in_progress` MCQ attempts.
 *
 * Respects per-group `mcq_exam_groups.endTime` overrides when resolving each
 * student's deadline window, and guards updates with `status != 'completed'`
 * so concurrent student submissions are never overwritten.
 */
export async function finalizeExpiredMcqAttempts(
  examId: string,
  now: Date = new Date(),
): Promise<number> {
  try {
    const exam = await db.query.mcqExams.findFirst({
      where: eq(mcqExams.id, examId),
      columns: {
        id: true,
        durationMinutes: true,
        endTime: true,
        marksPerQuestion: true,
      },
    });

    if (!exam) {
      return 0;
    }

    const inProgressAttempts = await db.query.mcqAttempts.findMany({
      where: and(
        eq(mcqAttempts.examId, examId),
        eq(mcqAttempts.status, "in_progress"),
      ),
    });

    if (inProgressAttempts.length === 0) {
      return 0;
    }

    const userIds = inProgressAttempts.map((a) => a.userId);
    const [slots, memberships] = await Promise.all([
      db.query.mcqExamGroups.findMany({
        where: eq(mcqExamGroups.examId, examId),
        columns: { groupId: true, endTime: true },
      }),
      db.query.userGroupMembers.findMany({
        where: inArray(userGroupMembers.userId, userIds),
        columns: { userId: true, groupId: true },
      }),
    ]);

    const slotEndByGroup = new Map<string, Date | null>(
      slots.map((slot) => [slot.groupId, slot.endTime]),
    );
    const userSlotEndTimes = new Map<string, Array<Date | null>>();
    for (const membership of memberships) {
      if (!slotEndByGroup.has(membership.groupId)) continue;
      const list = userSlotEndTimes.get(membership.userId) ?? [];
      list.push(slotEndByGroup.get(membership.groupId) ?? null);
      userSlotEndTimes.set(membership.userId, list);
    }

    const expired: Array<{
      attempt: (typeof inProgressAttempts)[number];
      completedAt: Date;
    }> = [];

    for (const attempt of inProgressAttempts) {
      const windowEndTime = getLatestEffectiveEndTime(
        exam.endTime,
        userSlotEndTimes.get(attempt.userId) ?? [],
      );
      const completedAt = getExpiredMcqAttemptCompletedAt({
        startedAt: attempt.startedAt,
        durationMinutes: exam.durationMinutes,
        windowEndTime,
        now,
      });
      if (completedAt) {
        expired.push({ attempt, completedAt });
      }
    }

    if (expired.length === 0) {
      return 0;
    }

    const assignedQuestionIds = Array.from(
      new Set(
        expired
          .filter(({ attempt }) => !attempt.isTerminated)
          .flatMap(({ attempt }) =>
            attempt.assignedQuestions.map((s) => s.questionId),
          ),
      ),
    );

    const questionRows =
      assignedQuestionIds.length > 0
        ? await db.query.mcqQuestions.findMany({
            where: inArray(mcqQuestions.id, assignedQuestionIds),
            columns: { id: true, correctOption: true, correctOptions: true },
          })
        : [];
    const questionMap = new Map(questionRows.map((q) => [q.id, q]));

    const results = await Promise.all(
      expired.map(({ attempt, completedAt }) =>
        db.transaction(async (tx) => {
          const [lockedAttempt] = await tx
            .select()
            .from(mcqAttempts)
            .where(eq(mcqAttempts.id, attempt.id))
            .for("update");

          if (!lockedAttempt || lockedAttempt.status !== "in_progress") {
            return [];
          }

          if (lockedAttempt.isTerminated) {
            return tx
              .update(mcqAttempts)
              .set({
                status: "completed",
                score: 0,
                correctCount: 0,
                completedAt,
              })
              .where(
                and(
                  eq(mcqAttempts.id, lockedAttempt.id),
                  eq(mcqAttempts.status, "in_progress"),
                ),
              )
              .returning({ id: mcqAttempts.id });
          }

          const answers = await tx
            .select()
            .from(mcqAttemptAnswers)
            .where(eq(mcqAttemptAnswers.attemptId, lockedAttempt.id));
          const answerMap = new Map(answers.map((a) => [a.questionId, a]));

          let correctCount = 0;
          let totalScore = 0;
          for (const slot of lockedAttempt.assignedQuestions) {
            const q = questionMap.get(slot.questionId);
            if (!q) continue;
            const ans = answerMap.get(slot.questionId);
            const correctOptions = resolveCorrectOptions(q);
            const selectedOptions = normalizeMcqSelectedOptions(
              ans?.selectedOptions,
              ans?.selectedOption,
            );
            const scored = scoreMcqQuestion({
              selectedOptions,
              correctOptions,
              marksPerQuestion: exam.marksPerQuestion,
            });
            totalScore += scored.earnedMarks;
            if (scored.isFullyCorrect) {
              correctCount += 1;
            }
          }

          const score = Number(totalScore.toFixed(2));
          return tx
            .update(mcqAttempts)
            .set({
              status: "completed",
              correctCount,
              score,
              completedAt,
            })
            .where(
              and(
                eq(mcqAttempts.id, lockedAttempt.id),
                eq(mcqAttempts.status, "in_progress"),
              ),
            )
            .returning({ id: mcqAttempts.id });
        }),
      ),
    );

    return results.reduce((count, rows) => count + rows.length, 0);
  } catch (error) {
    console.error("Failed to finalize expired MCQ attempts:", error);
    return 0;
  }
}
