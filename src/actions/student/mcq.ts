"use server";

import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { userGroupMembers } from "@/db/schema/groups";
import {
  type McqOptionKey,
  mcqAttemptAnswers,
  mcqAttempts,
  mcqExamAttendance,
  mcqExamGroups,
  mcqExams,
  mcqMalpracticeEvents,
  mcqQuestions,
} from "@/db/schema/mcq";
import { auth } from "@/lib/auth";
import type { ExamTimingSnapshot } from "@/lib/exam";
import {
  buildAssignedMcqSlots,
  buildMcqTimingSnapshot,
  deriveMcqExamStatus,
  getExpiredMcqAttemptCompletedAt,
  type McqShuffleMode,
  normalizeMcqSelectedOptions,
  resolveCorrectOptions,
  scoreMcqQuestion,
  sortMcqOptions,
} from "@/lib/mcq";
import {
  generateShieldItChallenge,
  type ShieldItSignaturePayload,
  verifyShieldItSignature,
} from "@/lib/shieldit/shieldit-verifier";

const MAX_MALPRACTICE_LIMIT = 3;

export async function getShieldItMcqChallenge(examId?: string): Promise<
  | { success: true; userId: string; nonce: string; timestamp: number }
  | { success: false; error: string }
> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  const challenge = await generateShieldItChallenge(session.user.id, examId);
  return {
    success: true,
    userId: session.user.id,
    ...challenge,
  };
}

async function requireStudentSession() {
  const session = await auth.api.getSession({
    headers: await headers(),
  });
  if (!session?.user) {
    redirect("/auth/sign-in");
  }
  if (session.user.role !== "student") {
    redirect("/redirect");
  }
  return session;
}

export async function resolveStudentMcqWindow(examId: string, userId: string) {
  const [exam, memberships] = await Promise.all([
    db.query.mcqExams.findFirst({
      where: eq(mcqExams.id, examId),
      with: {
        groups: true,
      },
    }),
    db.query.userGroupMembers.findMany({
      where: eq(userGroupMembers.userId, userId),
      columns: { groupId: true },
    }),
  ]);

  if (!exam) return null;

  const userGroupIds = new Set(memberships.map((m) => m.groupId));
  const matchingGroups = exam.groups.filter((g) => userGroupIds.has(g.groupId));
  if (matchingGroups.length === 0) return null;

  const now = new Date();
  const activeSlot = matchingGroups.find((g) => {
    const start = g.startTime ?? exam.startTime;
    const end = g.endTime ?? exam.endTime;
    return now >= start && now <= end;
  });

  const targetSlot = activeSlot ?? matchingGroups[0];
  const effectiveStart = targetSlot.startTime ?? exam.startTime;
  const effectiveEnd = targetSlot.endTime ?? exam.endTime;

  return {
    exam,
    effectiveStart,
    effectiveEnd,
    targetGroupId: targetSlot.groupId,
    attendancePosted: targetSlot.attendancePosted,
    matchingGroups,
  };
}

export async function getStudentMcqExams() {
  const session = await requireStudentSession();
  const userId = session.user.id;

  const memberships = await db.query.userGroupMembers.findMany({
    where: eq(userGroupMembers.userId, userId),
    columns: { groupId: true },
  });
  const userGroupIds = memberships.map((m) => m.groupId);
  if (userGroupIds.length === 0) {
    return [];
  }

  const assignedGroupRows = await db.query.mcqExamGroups.findMany({
    where: inArray(mcqExamGroups.groupId, userGroupIds),
    columns: { examId: true },
  });
  const examIds = Array.from(new Set(assignedGroupRows.map((r) => r.examId)));
  if (examIds.length === 0) {
    return [];
  }

  const [examsList, userAttempts, attendanceRows] = await Promise.all([
    db.query.mcqExams.findMany({
      where: inArray(mcqExams.id, examIds),
      orderBy: (e, { asc }) => [asc(e.startTime)],
      with: {
        groups: {
          where: inArray(mcqExamGroups.groupId, userGroupIds),
          with: {
            group: { columns: { id: true, name: true } },
          },
        },
      },
    }),
    db.query.mcqAttempts.findMany({
      where: and(
        eq(mcqAttempts.userId, userId),
        inArray(mcqAttempts.examId, examIds),
      ),
    }),
    db.query.mcqExamAttendance.findMany({
      where: and(
        eq(mcqExamAttendance.userId, userId),
        inArray(mcqExamAttendance.examId, examIds),
      ),
    }),
  ]);

  const attemptMap = new Map(userAttempts.map((a) => [a.examId, a]));
  const now = new Date();

  return examsList.map((exam) => {
    const activeSlot = exam.groups.find((g) => {
      const start = g.startTime ?? exam.startTime;
      const end = g.endTime ?? exam.endTime;
      return now >= start && now <= end;
    });
    const targetSlot = activeSlot ?? exam.groups[0];
    const effectiveStart = targetSlot?.startTime ?? exam.startTime;
    const effectiveEnd = targetSlot?.endTime ?? exam.endTime;
    const status = deriveMcqExamStatus(effectiveStart, effectiveEnd, now);

    const attempt = attemptMap.get(exam.id);
    const attendance =
      attendanceRows.find(
        (a) => a.examId === exam.id && a.groupId === targetSlot?.groupId,
      ) ?? attendanceRows.find((a) => a.examId === exam.id && a.groupId === null);
    const attendanceLocked =
      Boolean(targetSlot?.attendancePosted) &&
      Boolean(attendance && !attendance.present);

    return {
      id: exam.id,
      title: exam.title,
      description: exam.description,
      durationMinutes: exam.durationMinutes,
      questionCount: exam.questionCount,
      marksPerQuestion: exam.marksPerQuestion,
      totalMarks: Number(
        (exam.questionCount * exam.marksPerQuestion).toFixed(2),
      ),
      effectiveStart,
      effectiveEnd,
      computedStatus: status,
      sectionNames: exam.groups.map((g) => g.group.name),
      attemptStatus: attempt?.status ?? "not_started",
      score: attempt?.score ?? null,
      isTerminated: attempt?.isTerminated ?? false,
      attendanceLocked,
    };
  });
}

export async function getStudentMcqSectionAttendance(
  examId: string,
  userId: string,
  groupId: string,
) {
  const rows = await db.query.mcqExamAttendance.findMany({
    where: and(
      eq(mcqExamAttendance.examId, examId),
      eq(mcqExamAttendance.userId, userId),
      or(
        eq(mcqExamAttendance.groupId, groupId),
        isNull(mcqExamAttendance.groupId),
      ),
    ),
  });
  return rows.find((r) => r.groupId === groupId) ?? rows[0] ?? null;
}

export async function initializeMcqAttempt(
  examId: string,
  shielditPayload?: ShieldItSignaturePayload | null,
): Promise<{
  success: boolean;
  attemptId?: string;
  alreadyCompleted?: boolean;
  locked?: boolean;
  redirectPath?: string;
  error?: string;
}> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }
  const userId = session.user.id;

  const resolved = await resolveStudentMcqWindow(examId, userId);
  if (!resolved) {
    return {
      success: false,
      error: "You are not assigned to this MCQ examination.",
    };
  }

  const { exam, effectiveStart, effectiveEnd } = resolved;

  const isMasterEnabled = process.env.NEXT_PUBLIC_ENABLE_SHIELDIT !== "false";
  const isShieldItRequired =
    isMasterEnabled && (exam.requireShieldIt ?? true);
  const isShieldItHmacRequired = process.env.REQUIRE_SHIELDIT_HMAC !== "false";

  if (isShieldItRequired && (isShieldItHmacRequired || shielditPayload)) {
    if (!shielditPayload) {
      return {
        success: false,
        error:
          "ShieldIt Proctor Verification Required: Please ensure the official ShieldIt extension is active.",
      };
    }
    const verification = await verifyShieldItSignature(
      userId,
      examId,
      shielditPayload,
    );
    if (!verification.valid) {
      return {
        success: false,
        error:
          verification.reason ||
          "ShieldIt security verification failed: Unofficial or tampered extension detected.",
      };
    }
  }

  if (resolved.attendancePosted) {
    const attendance = await getStudentMcqSectionAttendance(
      examId,
      userId,
      resolved.targetGroupId,
    );
    if (attendance && !attendance.present) {
      return {
        success: false,
        locked: true,
        error:
          "Attendance has been posted and you were marked absent for this exam.",
      };
    }
  }

  const existing = await db.query.mcqAttempts.findFirst({
    where: and(eq(mcqAttempts.examId, examId), eq(mcqAttempts.userId, userId)),
  });

  if (existing) {
    if (existing.status === "completed") {
      return {
        success: true,
        alreadyCompleted: true,
        redirectPath: `/mcq/${examId}/results`,
      };
    }

    if (existing.status === "in_progress") {
      const completedAt = getExpiredMcqAttemptCompletedAt({
        startedAt: existing.startedAt,
        durationMinutes: exam.durationMinutes,
        windowEndTime: effectiveEnd,
      });
      if (completedAt) {
        await gradeAndFinalizeMcqAttempt(existing.id, completedAt);
        return {
          success: true,
          alreadyCompleted: true,
          redirectPath: `/mcq/${examId}/results`,
        };
      }
    }

    return { success: true, attemptId: existing.id };
  }

  const now = new Date();
  if (now < effectiveStart) {
    return { success: false, error: "This exam has not started yet." };
  }
  if (now > effectiveEnd) {
    return { success: false, error: "This exam window has already ended." };
  }

  const sectionPool = resolved.targetGroupId
    ? await db.query.mcqQuestions.findMany({
        where: and(
          eq(mcqQuestions.examId, examId),
          eq(mcqQuestions.groupId, resolved.targetGroupId),
        ),
        columns: {
          id: true,
          questionOrder: true,
          questionType: true,
          correctOptions: true,
          difficulty: true,
          optionE: true,
          optionF: true,
        },
      })
    : [];

  const pool =
    sectionPool.length > 0
      ? sectionPool
      : await db.query.mcqQuestions.findMany({
          where: and(
            eq(mcqQuestions.examId, examId),
            isNull(mcqQuestions.groupId),
          ),
          columns: {
            id: true,
            questionOrder: true,
            questionType: true,
            correctOptions: true,
            difficulty: true,
            optionE: true,
            optionF: true,
          },
        });

  if (pool.length === 0) {
    return {
      success: false,
      error: "No questions available in this exam.",
    };
  }

  const assignedQuestions = buildAssignedMcqSlots(
    pool,
    exam.questionCount,
    exam.shuffleMode as McqShuffleMode,
    exam.strategyType,
    exam.strategyConfig,
  );

  const [created] = await db
    .insert(mcqAttempts)
    .values({
      examId,
      userId,
      assignedQuestions,
      status: "in_progress",
      startedAt: now,
    })
    .returning({ id: mcqAttempts.id });

  revalidatePath(`/mcq`);
  return { success: true, attemptId: created.id };
}

export async function saveMcqAnswer({
  attemptId,
  questionId,
  selectedOption,
  selectedOptions,
  markedForReview,
}: {
  attemptId: string;
  questionId: string;
  selectedOption?: McqOptionKey | null;
  selectedOptions?: McqOptionKey[];
  markedForReview?: boolean;
}): Promise<{ success: boolean; error?: string }> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  const attempt = await db.query.mcqAttempts.findFirst({
    where: eq(mcqAttempts.id, attemptId),
    with: {
      exam: {
        columns: { durationMinutes: true, endTime: true },
      },
    },
  });

  if (!attempt || attempt.userId !== session.user.id) {
    return { success: false, error: "Attempt not found." };
  }
  if (attempt.status === "completed" || attempt.isTerminated) {
    return { success: false, error: "Exam already submitted." };
  }

  const resolved = await resolveStudentMcqWindow(attempt.examId, session.user.id);
  const timing = buildMcqTimingSnapshot({
    startedAt: attempt.startedAt,
    durationMinutes: attempt.exam.durationMinutes,
    windowEndTime: resolved?.effectiveEnd ?? attempt.exam.endTime,
  });
  if (!timing || timing.phase !== "before_deadline") {
    if (timing?.phase === "expired") {
      const expiredCompletedAt = new Date(
        Math.min(timing.graceDeadlineMs, timing.serverNowMs),
      );
      await gradeAndFinalizeMcqAttempt(attemptId, expiredCompletedAt);
    }
    return {
      success: false,
      error:
        timing?.phase === "grace_window"
          ? "Exam time has ended. Submitting your recorded answers..."
          : "Exam time has expired.",
    };
  }

  const validSlot = attempt.assignedQuestions.some(
    (s) => s.questionId === questionId,
  );
  if (!validSlot) {
    return { success: false, error: "Question not part of this attempt." };
  }

  const questionRow = await db.query.mcqQuestions.findFirst({
    where: eq(mcqQuestions.id, questionId),
    columns: { questionType: true },
  });

  return await db.transaction(async (tx) => {
    const [lockedAttempt] = await tx
      .select({
        id: mcqAttempts.id,
        status: mcqAttempts.status,
        isTerminated: mcqAttempts.isTerminated,
      })
      .from(mcqAttempts)
      .where(
        and(
          eq(mcqAttempts.id, attemptId),
          eq(mcqAttempts.userId, session.user.id),
        ),
      )
      .for("update");

    if (!lockedAttempt) {
      return { success: false, error: "Attempt not found." };
    }
    if (lockedAttempt.status !== "in_progress" || lockedAttempt.isTerminated) {
      return { success: false, error: "Exam already submitted." };
    }

    const existingAnswer = await tx.query.mcqAttemptAnswers.findFirst({
      where: and(
        eq(mcqAttemptAnswers.attemptId, attemptId),
        eq(mcqAttemptAnswers.questionId, questionId),
      ),
    });

    let nextSelectedOptions: McqOptionKey[];
    if (selectedOptions !== undefined) {
      const sorted = sortMcqOptions(selectedOptions);
      nextSelectedOptions =
        questionRow?.questionType === "single" ? sorted.slice(0, 1) : sorted;
    } else if (selectedOption !== undefined) {
      nextSelectedOptions = selectedOption ? [selectedOption] : [];
    } else {
      nextSelectedOptions = normalizeMcqSelectedOptions(
        existingAnswer?.selectedOptions,
        existingAnswer?.selectedOption,
      );
    }

    const nextSelected = nextSelectedOptions[0] ?? null;
    const nextMarked =
      markedForReview !== undefined
        ? markedForReview
        : (existingAnswer?.markedForReview ?? false);

    await tx
      .insert(mcqAttemptAnswers)
      .values({
        attemptId,
        questionId,
        selectedOption: nextSelected,
        selectedOptions: nextSelectedOptions,
        markedForReview: nextMarked,
      })
      .onConflictDoUpdate({
        target: [mcqAttemptAnswers.attemptId, mcqAttemptAnswers.questionId],
        set: {
          selectedOption: nextSelected,
          selectedOptions: nextSelectedOptions,
          markedForReview: nextMarked,
          updatedAt: new Date(),
        },
      });

    return { success: true };
  });
}

export async function gradeAndFinalizeMcqAttempt(
  attemptId: string,
  completedAtOverride?: Date,
) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });
  if (!session?.user || session.user.role !== "student") {
    return null;
  }

  const completedAt = completedAtOverride ?? new Date();

  return db.transaction(async (tx) => {
    const [lockedAttempt] = await tx
      .select()
      .from(mcqAttempts)
      .where(
        and(
          eq(mcqAttempts.id, attemptId),
          eq(mcqAttempts.userId, session.user.id),
        ),
      )
      .for("update");

    if (!lockedAttempt) return null;
    if (lockedAttempt.status === "completed") {
      return lockedAttempt;
    }

    if (lockedAttempt.isTerminated) {
      const [updated] = await tx
        .update(mcqAttempts)
        .set({
          status: "completed",
          score: 0,
          correctCount: 0,
          completedAt,
        })
        .where(
          and(
            eq(mcqAttempts.id, attemptId),
            eq(mcqAttempts.userId, session.user.id),
            ne(mcqAttempts.status, "completed"),
          ),
        )
        .returning();
      return updated ?? lockedAttempt;
    }

    const [examRow, answers] = await Promise.all([
      tx.query.mcqExams.findFirst({
        where: eq(mcqExams.id, lockedAttempt.examId),
        columns: { marksPerQuestion: true },
      }),
      tx
        .select()
        .from(mcqAttemptAnswers)
        .where(eq(mcqAttemptAnswers.attemptId, attemptId)),
    ]);

    if (!examRow) return null;

    const assignedIds = lockedAttempt.assignedQuestions.map(
      (s) => s.questionId,
    );
    const questionRows =
      assignedIds.length > 0
        ? await tx.query.mcqQuestions.findMany({
            where: inArray(mcqQuestions.id, assignedIds),
            columns: { id: true, correctOption: true, correctOptions: true },
          })
        : [];

    const questionMap = new Map(questionRows.map((q) => [q.id, q]));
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
        marksPerQuestion: examRow.marksPerQuestion,
      });
      totalScore += scored.earnedMarks;
      if (scored.isFullyCorrect) {
        correctCount += 1;
      }
    }

    const score = Number(totalScore.toFixed(2));

    const [updated] = await tx
      .update(mcqAttempts)
      .set({
        status: "completed",
        correctCount,
        score,
        completedAt,
      })
      .where(
        and(
          eq(mcqAttempts.id, attemptId),
          eq(mcqAttempts.userId, session.user.id),
          ne(mcqAttempts.status, "completed"),
        ),
      )
      .returning();

    return updated ?? lockedAttempt;
  });
}

export async function finishMcqAttempt({
  attemptId,
  source = "manual",
}: {
  attemptId: string;
  source?: "manual" | "auto";
}): Promise<{
  success: boolean;
  redirectPath?: string;
  error?: string;
  timing?: ExamTimingSnapshot;
}> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });
  if (!session?.user) {
    return { success: false, error: "Unauthorized" };
  }

  const attempt = await db.query.mcqAttempts.findFirst({
    where: eq(mcqAttempts.id, attemptId),
    with: {
      exam: {
        columns: {
          durationMinutes: true,
          endTime: true,
        },
      },
    },
  });
  if (!attempt || attempt.userId !== session.user.id) {
    return { success: false, error: "Attempt not found." };
  }

  if (attempt.status === "completed") {
    return {
      success: true,
      redirectPath: `/mcq/${attempt.examId}/results`,
    };
  }

  const resolved = await resolveStudentMcqWindow(attempt.examId, session.user.id);
  const timing = buildMcqTimingSnapshot({
    startedAt: attempt.startedAt,
    durationMinutes: attempt.exam.durationMinutes,
    windowEndTime: resolved?.effectiveEnd ?? attempt.exam.endTime,
  });

  // Auto-submit is only valid once the server-computed deadline is reached.
  if (source === "auto" && timing?.phase === "before_deadline") {
    return {
      success: false,
      error: "Auto-submit attempted before server deadline. Timer was resynced.",
      timing,
    };
  }

  const completedAtOverride =
    timing?.phase === "expired"
      ? new Date(Math.min(timing.graceDeadlineMs, timing.serverNowMs))
      : undefined;

  await gradeAndFinalizeMcqAttempt(attemptId, completedAtOverride);
  revalidatePath("/mcq");
  revalidatePath(`/mcq/${attempt.examId}/results`);

  return {
    success: true,
    redirectPath: `/mcq/${attempt.examId}/results`,
  };
}

export async function recordMcqMalpractice({
  attemptId,
  type,
  details,
  isSevere = true,
}: {
  attemptId: string;
  type: string;
  details?: string;
  isSevere?: boolean;
}) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });
  if (!session?.user || session.user.role !== "student") {
    return { success: false, terminated: false, warningsLeft: 0 };
  }

  const attempt = await db.query.mcqAttempts.findFirst({
    where: and(
      eq(mcqAttempts.id, attemptId),
      eq(mcqAttempts.userId, session.user.id),
    ),
  });
  if (!attempt) {
    return { success: false, terminated: false, warningsLeft: 0 };
  }
  if (attempt.status === "completed" || attempt.isTerminated) {
    return {
      success: true,
      terminated: attempt.isTerminated,
      warningsLeft: attempt.isTerminated
        ? 0
        : Math.max(0, MAX_MALPRACTICE_LIMIT - attempt.malpracticeCount),
      redirectPath: attempt.isTerminated
        ? `/mcq/${attempt.examId}/results`
        : undefined,
    };
  }

  if (!isSevere) {
    await db.insert(mcqMalpracticeEvents).values({
      attemptId,
      type,
      details,
    });
    return {
      success: true,
      terminated: false,
      warningsLeft: Math.max(
        0,
        MAX_MALPRACTICE_LIMIT - attempt.malpracticeCount,
      ),
    };
  }

  const result = await db.transaction(async (tx) => {
    const nextCountExpr = sql`${mcqAttempts.malpracticeCount} + 1`;
    const shouldTerminateExpr = sql`${mcqAttempts.malpracticeCount} + 1 >= ${MAX_MALPRACTICE_LIMIT}`;

    const [updated] = await tx
      .update(mcqAttempts)
      .set({
        malpracticeCount: nextCountExpr,
        isTerminated: sql<boolean>`CASE WHEN ${shouldTerminateExpr} THEN true ELSE ${mcqAttempts.isTerminated} END`,
        status: sql<
          typeof attempt.status
        >`CASE WHEN ${shouldTerminateExpr} THEN 'completed'::"mcq_attempt_status" ELSE ${mcqAttempts.status} END`,
        score: sql<number>`CASE WHEN ${shouldTerminateExpr} THEN 0 ELSE ${mcqAttempts.score} END`,
        correctCount: sql<number>`CASE WHEN ${shouldTerminateExpr} THEN 0 ELSE ${mcqAttempts.correctCount} END`,
        completedAt: sql<Date | null>`CASE WHEN ${shouldTerminateExpr} THEN now() ELSE ${mcqAttempts.completedAt} END`,
      })
      .where(
        and(
          eq(mcqAttempts.id, attemptId),
          eq(mcqAttempts.userId, session.user.id),
          ne(mcqAttempts.status, "completed"),
          eq(mcqAttempts.isTerminated, false),
        ),
      )
      .returning({
        examId: mcqAttempts.examId,
        malpracticeCount: mcqAttempts.malpracticeCount,
        isTerminated: mcqAttempts.isTerminated,
      });

    if (!updated) {
      const latest = await tx.query.mcqAttempts.findFirst({
        where: eq(mcqAttempts.id, attemptId),
        columns: { isTerminated: true, malpracticeCount: true },
      });
      return {
        alreadyDone: true as const,
        isTerminated: latest?.isTerminated ?? false,
        malpracticeCount: latest?.malpracticeCount ?? attempt.malpracticeCount,
      };
    }

    await tx.insert(mcqMalpracticeEvents).values({
      attemptId,
      type,
      details,
    });

    return {
      alreadyDone: false as const,
      examId: updated.examId,
      malpracticeCount: updated.malpracticeCount,
      isTerminated: updated.isTerminated,
    };
  });

  if (result.alreadyDone) {
    return {
      success: true,
      terminated: result.isTerminated,
      warningsLeft: result.isTerminated
        ? 0
        : Math.max(0, MAX_MALPRACTICE_LIMIT - result.malpracticeCount),
      redirectPath: result.isTerminated
        ? `/mcq/${attempt.examId}/results`
        : undefined,
    };
  }

  if (result.isTerminated) {
    revalidatePath("/mcq");
    revalidatePath(`/mcq/${result.examId}/results`);
  }

  return {
    success: true,
    terminated: result.isTerminated,
    warningsLeft: Math.max(0, MAX_MALPRACTICE_LIMIT - result.malpracticeCount),
    redirectPath: result.isTerminated
      ? `/mcq/${result.examId}/results`
      : undefined,
  };
}

export async function getMcqTimingSnapshot(attemptId: string) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });
  if (!session?.user) {
    return { success: false as const, error: "Unauthorized" };
  }

  const attempt = await db.query.mcqAttempts.findFirst({
    where: eq(mcqAttempts.id, attemptId),
    with: {
      exam: {
        columns: { durationMinutes: true, endTime: true },
      },
    },
  });
  if (!attempt || attempt.userId !== session.user.id) {
    return { success: false as const, error: "Attempt not found" };
  }

  const resolved = await resolveStudentMcqWindow(
    attempt.examId,
    session.user.id,
  );
  const timing = buildMcqTimingSnapshot({
    startedAt: attempt.startedAt ?? new Date(),
    durationMinutes: attempt.exam.durationMinutes,
    windowEndTime: resolved?.effectiveEnd ?? attempt.exam.endTime,
  });

  return {
    success: true as const,
    timing,
  };
}

export async function checkMcqAttendanceStatus(attemptId: string) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });
  if (!session?.user) {
    return { locked: false };
  }

  const attempt = await db.query.mcqAttempts.findFirst({
    where: eq(mcqAttempts.id, attemptId),
    with: {
      exam: {
        columns: { id: true, attendancePosted: true },
      },
    },
  });

  if (!attempt || attempt.userId !== session.user.id) {
    return { locked: false };
  }

  const resolved = await resolveStudentMcqWindow(
    attempt.exam.id,
    session.user.id,
  );
  if (!resolved?.attendancePosted) {
    return { locked: false, examId: attempt.exam.id };
  }

  const attendance = await getStudentMcqSectionAttendance(
    attempt.exam.id,
    session.user.id,
    resolved.targetGroupId,
  );

  return {
    locked: Boolean(attendance && !attendance.present),
    examId: attempt.exam.id,
  };
}
