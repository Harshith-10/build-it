"use server";

import { and, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { userGroupMembers } from "@/db/schema/groups";
import {
  mcqAttempts,
  mcqExamAttendance,
  mcqExamGroupFaculty,
  mcqExamGroups,
  mcqExams,
  mcqMalpracticeEvents,
  mcqQuestions,
  type McqStrategyConfig,
  type McqStrategyType,
} from "@/db/schema/mcq";
import {
  getUserDepartment,
  requireAdmin,
  requireFacultyOrAdmin,
} from "@/lib/auth-access";
import {
  deriveMcqExamStatus,
  type McqQuestionInput,
  type McqShuffleMode,
  resolveCorrectOptions,
  resolveMcqDifficulty,
  resolveQuestionType,
  validateMcqPoolSplit,
} from "@/lib/mcq";
import { finalizeExpiredMcqAttempts } from "@/lib/mcq-finalization";

export type McqGroupAssignmentInput = {
  groupId: string;
  startTime?: string | null;
  endTime?: string | null;
  facultyIds: string[];
};

export type UpsertMcqExamInput = {
  id?: string;
  title: string;
  description?: string | null;
  startTime: string;
  endTime: string;
  durationMinutes?: number;
  timePerQuestionMinutes: number;
  strategyType?: McqStrategyType;
  strategyConfig?: McqStrategyConfig | null;
  questionCount: number;
  marksPerQuestion: number;
  shuffleMode: McqShuffleMode;
  requireShieldIt?: boolean;
  questions?: McqQuestionInput[];
  assignments: McqGroupAssignmentInput[];
};

function revalidateMcqPaths(examId?: string) {
  revalidatePath("/admin/mcq");
  revalidatePath("/faculty/mcq");
  revalidatePath("/mcq");
  if (examId) {
    revalidatePath(`/admin/mcq/${examId}`);
    revalidatePath(`/admin/mcq/${examId}/edit`);
    revalidatePath(`/admin/mcq/${examId}/attendance`);
    revalidatePath(`/admin/mcq/${examId}/submissions`);
    revalidatePath(`/faculty/mcq/${examId}`);
    revalidatePath(`/faculty/mcq/${examId}/attendance`);
    revalidatePath(`/faculty/mcq/${examId}/submissions`);
  }
}

export async function getMcqExams({
  page = 1,
  limit = 10,
  search = "",
  sort = "createdAt",
  order = "desc",
}: {
  page?: number;
  limit?: number;
  search?: string;
  sort?: string;
  order?: "asc" | "desc";
}) {
  const session = await requireFacultyOrAdmin();
  const isAdmin = session.user.role === "admin";
  const userId = session.user.id;
  const offset = (page - 1) * limit;

  let assignedExamIds: string[] = [];
  if (!isAdmin) {
    const assignments = await db.query.mcqExamGroupFaculty.findMany({
      where: eq(mcqExamGroupFaculty.facultyId, userId),
      columns: { examId: true },
    });
    assignedExamIds = Array.from(new Set(assignments.map((a) => a.examId)));
    if (assignedExamIds.length === 0) {
      return { exams: [], total: 0, page, limit };
    }
  }

  const searchClause = search
    ? or(
        ilike(mcqExams.title, `%${search}%`),
        ilike(mcqExams.description, `%${search}%`),
      )
    : undefined;

  const accessClause = !isAdmin
    ? inArray(mcqExams.id, assignedExamIds)
    : undefined;

  const whereClause =
    searchClause && accessClause
      ? and(searchClause, accessClause)
      : searchClause || accessClause;

  let orderExpr = desc(mcqExams.createdAt);
  switch (sort) {
    case "title":
      orderExpr =
        order === "asc"
          ? sql`${mcqExams.title} asc`
          : sql`${mcqExams.title} desc`;
      break;
    case "startTime":
      orderExpr =
        order === "asc"
          ? sql`${mcqExams.startTime} asc`
          : sql`${mcqExams.startTime} desc`;
      break;
    default:
      orderExpr =
        order === "asc"
          ? sql`${mcqExams.createdAt} asc`
          : sql`${mcqExams.createdAt} desc`;
      break;
  }

  const [rows, countRes] = await Promise.all([
    db.query.mcqExams.findMany({
      where: whereClause,
      limit,
      offset,
      orderBy: [orderExpr],
      with: {
        groups: {
          with: {
            group: {
              columns: { id: true, name: true },
            },
          },
        },
        groupFaculty: {
          columns: { groupId: true, facultyId: true },
        },
      },
    }),
    db
      .select({ count: sql<number>`count(*)` })
      .from(mcqExams)
      .where(whereClause),
  ]);

  const examIds = rows.map((r) => r.id);
  const defaultCountsMap = new Map<string, number>();
  const sectionCountsMap = new Map<string, number>();

  if (examIds.length > 0) {
    const qCounts = await db
      .select({
        examId: mcqQuestions.examId,
        groupId: mcqQuestions.groupId,
        count: sql<number>`count(*)`,
      })
      .from(mcqQuestions)
      .where(inArray(mcqQuestions.examId, examIds))
      .groupBy(mcqQuestions.examId, mcqQuestions.groupId);

    for (const qc of qCounts) {
      if (qc.groupId === null) {
        defaultCountsMap.set(qc.examId, Number(qc.count));
      } else {
        sectionCountsMap.set(`${qc.examId}:${qc.groupId}`, Number(qc.count));
      }
    }
  }

  const now = new Date();
  const formatted = rows.map((row) => {
    const facultyGroups = isAdmin
      ? row.groups
      : row.groups.filter((g) =>
          row.groupFaculty.some(
            (gf) => gf.groupId === g.groupId && gf.facultyId === userId,
          ),
        );

    const effectiveStart =
      !isAdmin && facultyGroups[0]?.startTime
        ? facultyGroups[0].startTime
        : row.startTime;
    const effectiveEnd =
      !isAdmin && facultyGroups[0]?.endTime
        ? facultyGroups[0].endTime
        : row.endTime;

    const defaultPoolSize = defaultCountsMap.get(row.id) ?? 0;
    const primarySectionPool =
      !isAdmin && facultyGroups[0]
        ? sectionCountsMap.get(`${row.id}:${facultyGroups[0].groupId}`)
        : undefined;
    const attendancePosted =
      facultyGroups.length > 0 &&
      facultyGroups.every((g) => g.attendancePosted);

    return {
      id: row.id,
      title: row.title,
      description: row.description,
      startTime: effectiveStart,
      endTime: effectiveEnd,
      durationMinutes: row.durationMinutes,
      timePerQuestionMinutes: row.timePerQuestionMinutes,
      strategyType: row.strategyType,
      strategyConfig: row.strategyConfig,
      questionCount: row.questionCount,
      marksPerQuestion: row.marksPerQuestion,
      totalMarks: Number((row.questionCount * row.marksPerQuestion).toFixed(2)),
      poolSize:
        primarySectionPool && primarySectionPool > 0
          ? primarySectionPool
          : defaultPoolSize,
      shuffleMode: row.shuffleMode,
      requireShieldIt: row.requireShieldIt,
      attendancePosted,
      status: deriveMcqExamStatus(effectiveStart, effectiveEnd, now),
      createdAt: row.createdAt,
      sections: facultyGroups.map((g) => ({
        groupId: g.groupId,
        groupName: g.group.name,
        startTime: g.startTime ?? row.startTime,
        endTime: g.endTime ?? row.endTime,
      })),
      canManage: isAdmin,
    };
  });

  return {
    exams: formatted,
    total: Number(countRes[0]?.count || 0),
    page,
    limit,
  };
}

export async function getMcqExamById(examId: string) {
  const session = await requireFacultyOrAdmin();
  const isAdmin = session.user.role === "admin";
  const userId = session.user.id;

  const exam = await db.query.mcqExams.findFirst({
    where: eq(mcqExams.id, examId),
    with: {
      groups: {
        with: {
          group: {
            columns: { id: true, name: true },
          },
        },
      },
      groupFaculty: {
        with: {
          faculty: {
            columns: { id: true, name: true, email: true },
          },
        },
      },
      questions: {
        orderBy: (q, { asc }) => [asc(q.questionOrder)],
      },
    },
  });

  if (!exam) return null;

  if (!isAdmin) {
    const isAssigned = exam.groupFaculty.some((gf) => gf.facultyId === userId);
    if (!isAssigned) {
      return null;
    }
  }

  const assignedGroupFacultyMap = new Map<string, typeof exam.groupFaculty>();
  for (const gf of exam.groupFaculty) {
    const existing = assignedGroupFacultyMap.get(gf.groupId) ?? [];
    existing.push(gf);
    assignedGroupFacultyMap.set(gf.groupId, existing);
  }

  const visibleGroups = isAdmin
    ? exam.groups
    : exam.groups.filter((g) =>
        exam.groupFaculty.some(
          (gf) => gf.groupId === g.groupId && gf.facultyId === userId,
        ),
      );

  const visibleGroupIds = visibleGroups.map((g) => g.groupId);
  const attemptRows = await db.query.mcqAttempts.findMany({
    where: eq(mcqAttempts.examId, examId),
    columns: { userId: true },
  });
  const attemptUserIds = new Set(attemptRows.map((a) => a.userId));
  const sectionHasAttemptsSet = new Set<string>();

  if (attemptUserIds.size > 0 && visibleGroupIds.length > 0) {
    const memberships = await db.query.userGroupMembers.findMany({
      where: and(
        inArray(userGroupMembers.groupId, visibleGroupIds),
        inArray(userGroupMembers.userId, Array.from(attemptUserIds)),
      ),
      columns: { groupId: true },
    });
    for (const m of memberships) {
      sectionHasAttemptsSet.add(m.groupId);
    }
  }

  const mapQuestion = (q: (typeof exam.questions)[number]) => {
    const correctOptions = resolveCorrectOptions(q);
    return {
      id: q.id,
      questionOrder: q.questionOrder,
      questionText: q.questionText,
      optionA: q.optionA,
      optionB: q.optionB,
      optionC: q.optionC,
      optionD: q.optionD,
      optionE: q.optionE,
      optionF: q.optionF,
      difficulty: resolveMcqDifficulty(q.difficulty),
      questionType: resolveQuestionType({
        questionType: q.questionType,
        correctOptions,
      }),
      correctOption: correctOptions[0],
      correctOptions,
    };
  };

  const defaultQuestions = exam.questions
    .filter((q) => q.groupId === null)
    .map(mapQuestion);
  const sectionQuestionsMap = new Map<
    string,
    ReturnType<typeof mapQuestion>[]
  >();
  for (const q of exam.questions) {
    if (!q.groupId) continue;
    const existingList = sectionQuestionsMap.get(q.groupId) ?? [];
    existingList.push(mapQuestion(q));
    sectionQuestionsMap.set(q.groupId, existingList);
  }

  const mappedGroups = visibleGroups.map((g) => {
    const facultyEntries = assignedGroupFacultyMap.get(g.groupId) ?? [];
    const customQuestions = sectionQuestionsMap.get(g.groupId) ?? [];
    const hasCustomQuestionBank = customQuestions.length > 0;
    const effectiveQuestions = hasCustomQuestionBank
      ? customQuestions
      : defaultQuestions;

    return {
      groupId: g.groupId,
      group: g.group,
      startTime: g.startTime,
      endTime: g.endTime,
      attendancePosted: g.attendancePosted,
      hasAttempts: sectionHasAttemptsSet.has(g.groupId),
      hasCustomQuestionBank,
      poolSize: effectiveQuestions.length,
      questions: effectiveQuestions,
      facultyIds: facultyEntries.map((f) => f.facultyId),
      facultyList: facultyEntries.map((f) => ({
        id: f.faculty.id,
        name: f.faculty.name,
        email: f.faculty.email,
      })),
    };
  });

  const primaryQuestions = isAdmin
    ? defaultQuestions
    : (mappedGroups[0]?.questions ?? defaultQuestions);
  const attendancePosted =
    mappedGroups.length > 0 && mappedGroups.every((g) => g.attendancePosted);

  return {
    id: exam.id,
    title: exam.title,
    description: exam.description,
    startTime: exam.startTime,
    endTime: exam.endTime,
    durationMinutes: exam.durationMinutes,
    timePerQuestionMinutes: exam.timePerQuestionMinutes,
    strategyType: exam.strategyType,
    strategyConfig: exam.strategyConfig,
    questionCount: exam.questionCount,
    marksPerQuestion: exam.marksPerQuestion,
    totalMarks: Number((exam.questionCount * exam.marksPerQuestion).toFixed(2)),
    shuffleMode: exam.shuffleMode,
    requireShieldIt: exam.requireShieldIt,
    attendancePosted,
    createdAt: exam.createdAt,
    hasAttempts: attemptRows.length > 0,
    canManage: isAdmin,
    questions: primaryQuestions,
    poolSize: primaryQuestions.length,
    groups: mappedGroups,
  };
}

function buildMcqQuestionRows(
  examId: string,
  questions: McqQuestionInput[],
  groupId: string | null = null,
) {
  return questions.map((q, idx) => {
    const correctOptions = resolveCorrectOptions(q);
    return {
      examId,
      groupId,
      questionOrder: idx + 1,
      questionText: q.questionText,
      optionA: q.optionA,
      optionB: q.optionB,
      optionC: q.optionC,
      optionD: q.optionD,
      optionE: q.optionE?.trim() || null,
      optionF: q.optionF?.trim() || null,
      difficulty: resolveMcqDifficulty(q.difficulty),
      questionType: resolveQuestionType({
        questionType: q.questionType,
        correctOptions,
      }),
      correctOption: correctOptions[0],
      correctOptions,
    };
  });
}

function validateQuestionRowsInput(questions: McqQuestionInput[]): string | null {
  if (!Array.isArray(questions) || questions.length === 0) {
    return "Please upload a CSV or XLSX question bank.";
  }

  for (let idx = 0; idx < questions.length; idx++) {
    const q = questions[idx];
    const correctOptions = resolveCorrectOptions(q);
    if (
      !q.questionText?.trim() ||
      !q.optionA?.trim() ||
      !q.optionB?.trim() ||
      !q.optionC?.trim() ||
      !q.optionD?.trim() ||
      correctOptions.length === 0
    ) {
      return `Question #${idx + 1} is missing required fields or correct options.`;
    }
    if (correctOptions.includes("E") && !q.optionE?.trim()) {
      return `Question #${idx + 1} selects E as correct, but option E is empty.`;
    }
    if (correctOptions.includes("F") && !q.optionF?.trim()) {
      return `Question #${idx + 1} selects F as correct, but option F is empty.`;
    }
  }

  return null;
}

async function hasSectionMcqAttempts(
  examId: string,
  groupId: string,
): Promise<boolean> {
  const members = await db.query.userGroupMembers.findMany({
    where: eq(userGroupMembers.groupId, groupId),
    columns: { userId: true },
  });
  const memberIds = members.map((m) => m.userId);
  if (memberIds.length === 0) return false;

  const attemptRes = await db
    .select({ count: sql<number>`count(*)` })
    .from(mcqAttempts)
    .where(
      and(
        eq(mcqAttempts.examId, examId),
        inArray(mcqAttempts.userId, memberIds),
      ),
    );
  return Number(attemptRes[0]?.count || 0) > 0;
}

export async function upsertMcqExam(input: UpsertMcqExamInput): Promise<{
  success: boolean;
  examId?: string;
  error?: string;
}> {
  // Phase 1: Admin-only creation & assignment; can be opened to faculty later
  const session = await requireAdmin();
  const departmentId = await getUserDepartment(session.user.id);

  const title = input.title.trim();
  if (title.length < 3) {
    return { success: false, error: "Title must be at least 3 characters." };
  }

  const startTime = new Date(input.startTime);
  const endTime = new Date(input.endTime);
  if (Number.isNaN(startTime.getTime()) || Number.isNaN(endTime.getTime())) {
    return { success: false, error: "Valid start and end times are required." };
  }
  if (endTime <= startTime) {
    return { success: false, error: "End time must be after start time." };
  }
  const timePerQuestionMinutes = Number(input.timePerQuestionMinutes);
  if (!Number.isFinite(timePerQuestionMinutes) || timePerQuestionMinutes <= 0) {
    return {
      success: false,
      error: "Time per question must be greater than 0 minutes.",
    };
  }
  const strategyType: McqStrategyType =
    input.strategyType === "difficulty_mix" ? "difficulty_mix" : "random_n";
  const easyCount = Math.max(0, Math.floor(input.strategyConfig?.easy ?? 0));
  const mediumCount = Math.max(
    0,
    Math.floor(input.strategyConfig?.medium ?? 0),
  );
  const hardCount = Math.max(0, Math.floor(input.strategyConfig?.hard ?? 0));
  const effectiveQuestionCount =
    strategyType === "difficulty_mix"
      ? easyCount + mediumCount + hardCount
      : Math.max(0, Math.floor(input.questionCount));

  if (effectiveQuestionCount < 1) {
    return {
      success: false,
      error:
        strategyType === "difficulty_mix"
          ? "Total Easy + Medium + Hard questions must be at least 1."
          : "Number of questions must be at least 1.",
    };
  }
  const normalizedStrategyConfig: McqStrategyConfig =
    strategyType === "difficulty_mix"
      ? { easy: easyCount, medium: mediumCount, hard: hardCount }
      : { count: effectiveQuestionCount };

  const durationMinutes = Math.max(
    1,
    Math.ceil(effectiveQuestionCount * timePerQuestionMinutes),
  );
  if (input.marksPerQuestion <= 0) {
    return {
      success: false,
      error: "Marks per question must be greater than 0.",
    };
  }
  if (!input.assignments || input.assignments.length === 0) {
    return {
      success: false,
      error: "Please assign at least one group/section.",
    };
  }

  for (const assignment of input.assignments) {
    if (assignment.startTime && assignment.endTime) {
      const s = new Date(assignment.startTime);
      const e = new Date(assignment.endTime);
      if (e <= s) {
        return {
          success: false,
          error: "Group override end time must be after start time.",
        };
      }
    }
  }

  try {
    if (input.id) {
      const existing = await db.query.mcqExams.findFirst({
        where: eq(mcqExams.id, input.id),
      });
      if (!existing) {
        return { success: false, error: "MCQ Exam not found." };
      }

      const existingQuestions = await db.query.mcqQuestions.findMany({
        where: and(
          eq(mcqQuestions.examId, input.id),
          isNull(mcqQuestions.groupId),
        ),
        columns: {
          id: true,
          difficulty: true,
          questionType: true,
          correctOptions: true,
        },
      });
      const existingPoolCount = existingQuestions.length;

      const newQuestions = input.questions;
      const effectivePoolSize =
        newQuestions && newQuestions.length > 0
          ? newQuestions.length
          : existingPoolCount;

      if (effectivePoolSize === 0) {
        return {
          success: false,
          error: "Please upload a CSV/XLSX question bank.",
        };
      }

      if (effectiveQuestionCount > effectivePoolSize) {
        return {
          success: false,
          error: `Selected question count (${effectiveQuestionCount}) cannot exceed uploaded pool size (${effectivePoolSize}).`,
        };
      }

      const poolForValidation =
        newQuestions && newQuestions.length > 0
          ? newQuestions
          : existingQuestions;
      const splitCheck = validateMcqPoolSplit(
        poolForValidation,
        effectiveQuestionCount,
        strategyType,
        normalizedStrategyConfig,
      );
      if (!splitCheck.valid) {
        return {
          success: false,
          error: splitCheck.error,
        };
      }

      if (newQuestions && newQuestions.length > 0) {
        const attemptCountRes = await db
          .select({ count: sql<number>`count(*)` })
          .from(mcqAttempts)
          .where(eq(mcqAttempts.examId, input.id));
        if (Number(attemptCountRes[0]?.count || 0) > 0) {
          return {
            success: false,
            error:
              "Cannot replace the question bank after students have already started attempts.",
          };
        }
      }

      const examId = input.id;
      const existingExamGroups = await db.query.mcqExamGroups.findMany({
        where: eq(mcqExamGroups.examId, examId),
        columns: { groupId: true, attendancePosted: true },
      });
      const existingPostedMap = new Map(
        existingExamGroups.map((g) => [g.groupId, g.attendancePosted]),
      );

      await db.transaction(async (tx) => {
        await tx
          .update(mcqExams)
          .set({
            title,
            description: input.description?.trim() || null,
            startTime,
            endTime,
            durationMinutes,
            timePerQuestionMinutes,
            strategyType,
            strategyConfig: normalizedStrategyConfig,
            questionCount: effectiveQuestionCount,
            marksPerQuestion: input.marksPerQuestion,
            shuffleMode: input.shuffleMode,
            requireShieldIt:
              input.requireShieldIt !== undefined
                ? Boolean(input.requireShieldIt)
                : true,
          })
          .where(eq(mcqExams.id, examId));

        if (newQuestions && newQuestions.length > 0) {
          await tx
            .delete(mcqQuestions)
            .where(
              and(
                eq(mcqQuestions.examId, examId),
                isNull(mcqQuestions.groupId),
              ),
            );
          await tx
            .insert(mcqQuestions)
            .values(buildMcqQuestionRows(examId, newQuestions, null));
        }

        await tx.delete(mcqExamGroups).where(eq(mcqExamGroups.examId, examId));
        await tx
          .delete(mcqExamGroupFaculty)
          .where(eq(mcqExamGroupFaculty.examId, examId));

        await tx.insert(mcqExamGroups).values(
          input.assignments.map((a) => ({
            examId,
            groupId: a.groupId,
            startTime: a.startTime ? new Date(a.startTime) : null,
            endTime: a.endTime ? new Date(a.endTime) : null,
            attendancePosted: existingPostedMap.get(a.groupId) ?? false,
          })),
        );

        const facultyRows = input.assignments.flatMap((a) =>
          (a.facultyIds || []).map((facultyId) => ({
            examId,
            groupId: a.groupId,
            facultyId,
          })),
        );
        if (facultyRows.length > 0) {
          await tx
            .insert(mcqExamGroupFaculty)
            .values(facultyRows)
            .onConflictDoNothing();
        }
      });

      revalidateMcqPaths(examId);
      return { success: true, examId };
    }

    // Create flow
    if (!input.questions || input.questions.length === 0) {
      return {
        success: false,
        error: "Please upload a CSV or XLSX question bank.",
      };
    }
    if (effectiveQuestionCount > input.questions.length) {
      return {
        success: false,
        error: `Selected question count (${effectiveQuestionCount}) cannot exceed uploaded pool size (${input.questions.length}).`,
      };
    }

    const splitCheck = validateMcqPoolSplit(
      input.questions,
      effectiveQuestionCount,
      strategyType,
      normalizedStrategyConfig,
    );
    if (!splitCheck.valid) {
      return {
        success: false,
        error: splitCheck.error,
      };
    }

    const questionsToInsert = input.questions;
    const createdId = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(mcqExams)
        .values({
          departmentId,
          createdBy: session.user.id,
          title,
          description: input.description?.trim() || null,
          startTime,
          endTime,
          durationMinutes,
          timePerQuestionMinutes,
          strategyType,
          strategyConfig: normalizedStrategyConfig,
          questionCount: effectiveQuestionCount,
          marksPerQuestion: input.marksPerQuestion,
          shuffleMode: input.shuffleMode,
          requireShieldIt:
            input.requireShieldIt !== undefined
              ? Boolean(input.requireShieldIt)
              : true,
        })
        .returning({ id: mcqExams.id });

      await tx
        .insert(mcqQuestions)
        .values(buildMcqQuestionRows(created.id, questionsToInsert));

      await tx.insert(mcqExamGroups).values(
        input.assignments.map((a) => ({
          examId: created.id,
          groupId: a.groupId,
          startTime: a.startTime ? new Date(a.startTime) : null,
          endTime: a.endTime ? new Date(a.endTime) : null,
        })),
      );

      const facultyRows = input.assignments.flatMap((a) =>
        (a.facultyIds || []).map((facultyId) => ({
          examId: created.id,
          groupId: a.groupId,
          facultyId,
        })),
      );
      if (facultyRows.length > 0) {
        await tx
          .insert(mcqExamGroupFaculty)
          .values(facultyRows)
          .onConflictDoNothing();
      }

      return created.id;
    });

    revalidateMcqPaths(createdId);
    return { success: true, examId: createdId };
  } catch (err) {
    console.error("[upsertMcqExam]", err);
    return { success: false, error: "Failed to save MCQ examination." };
  }
}

export async function updateMcqQuestionBank({
  examId,
  groupId,
  questions,
}: {
  examId: string;
  groupId?: string | null;
  questions: McqQuestionInput[];
}): Promise<{ success: boolean; poolSize?: number; error?: string }> {
  const session = await requireFacultyOrAdmin();
  const isAdmin = session.user.role === "admin";

  const validationError = validateQuestionRowsInput(questions);
  if (validationError) {
    return { success: false, error: validationError };
  }

  if (!isAdmin && !groupId) {
    return {
      success: false,
      error: "Please select a section to update its question bank.",
    };
  }

  try {
    const exam = await db.query.mcqExams.findFirst({
      where: eq(mcqExams.id, examId),
      columns: {
        id: true,
        questionCount: true,
        strategyType: true,
        strategyConfig: true,
      },
    });

    if (!exam) {
      return { success: false, error: "MCQ Exam not found." };
    }

    if (!isAdmin && groupId) {
      const assignment = await db.query.mcqExamGroupFaculty.findFirst({
        where: and(
          eq(mcqExamGroupFaculty.examId, examId),
          eq(mcqExamGroupFaculty.groupId, groupId),
          eq(mcqExamGroupFaculty.facultyId, session.user.id),
        ),
        columns: { id: true },
      });
      if (!assignment) {
        return {
          success: false,
          error:
            "You are not assigned to update this section's question bank.",
        };
      }
    }

    if (groupId) {
      const sectionHasAttempts = await hasSectionMcqAttempts(examId, groupId);
      if (sectionHasAttempts) {
        return {
          success: false,
          error:
            "Cannot replace the question bank for this section after students have already started attempts.",
        };
      }
    } else {
      const attemptCountRes = await db
        .select({ count: sql<number>`count(*)` })
        .from(mcqAttempts)
        .where(eq(mcqAttempts.examId, examId));
      if (Number(attemptCountRes[0]?.count || 0) > 0) {
        return {
          success: false,
          error:
            "Cannot replace the default question bank after students have already started attempts.",
        };
      }
    }

    if (exam.questionCount > questions.length) {
      return {
        success: false,
        error: `Selected question count (${exam.questionCount}) cannot exceed uploaded pool size (${questions.length}).`,
      };
    }

    const splitCheck = validateMcqPoolSplit(
      questions,
      exam.questionCount,
      exam.strategyType,
      exam.strategyConfig,
    );
    if (!splitCheck.valid) {
      return {
        success: false,
        error: splitCheck.error,
      };
    }

    const targetGroupId = groupId ?? null;
    await db.transaction(async (tx) => {
      await tx
        .delete(mcqQuestions)
        .where(
          targetGroupId
            ? and(
                eq(mcqQuestions.examId, examId),
                eq(mcqQuestions.groupId, targetGroupId),
              )
            : and(eq(mcqQuestions.examId, examId), isNull(mcqQuestions.groupId)),
        );
      await tx
        .insert(mcqQuestions)
        .values(buildMcqQuestionRows(examId, questions, targetGroupId));
      await tx
        .update(mcqExams)
        .set({ updatedAt: new Date() })
        .where(eq(mcqExams.id, examId));
    });

    revalidateMcqPaths(examId);
    return { success: true, poolSize: questions.length };
  } catch (err) {
    console.error("[updateMcqQuestionBank]", err);
    return {
      success: false,
      error: "Failed to update MCQ question bank.",
    };
  }
}

export async function saveMcqSectionScheduleAndQb({
  examId,
  groupId,
  startTime,
  endTime,
  questions,
}: {
  examId: string;
  groupId: string;
  startTime: string;
  endTime: string;
  questions?: McqQuestionInput[];
}): Promise<{ success: boolean; error?: string }> {
  const session = await requireFacultyOrAdmin();
  const isAdmin = session.user.role === "admin";

  const start = new Date(startTime);
  const end = new Date(endTime);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { success: false, error: "Valid start and end times are required." };
  }
  if (end <= start) {
    return { success: false, error: "End time must be after start time." };
  }

  if (!isAdmin) {
    const mapping = await db.query.mcqExamGroupFaculty.findFirst({
      where: and(
        eq(mcqExamGroupFaculty.examId, examId),
        eq(mcqExamGroupFaculty.groupId, groupId),
        eq(mcqExamGroupFaculty.facultyId, session.user.id),
      ),
    });
    if (!mapping) {
      return {
        success: false,
        error: "You are not assigned to manage this section.",
      };
    }
  }

  const hasNewQuestions = Array.isArray(questions) && questions.length > 0;
  if (hasNewQuestions && questions) {
    const validationError = validateQuestionRowsInput(questions);
    if (validationError) {
      return { success: false, error: validationError };
    }

    const exam = await db.query.mcqExams.findFirst({
      where: eq(mcqExams.id, examId),
      columns: {
        id: true,
        questionCount: true,
        strategyType: true,
        strategyConfig: true,
      },
    });
    if (!exam) {
      return { success: false, error: "MCQ Exam not found." };
    }

    const sectionHasAttempts = await hasSectionMcqAttempts(examId, groupId);
    if (sectionHasAttempts) {
      return {
        success: false,
        error:
          "Cannot replace the question bank for this section after students have already started attempts.",
      };
    }

    if (exam.questionCount > questions.length) {
      return {
        success: false,
        error: `Selected question count (${exam.questionCount}) cannot exceed uploaded pool size (${questions.length}).`,
      };
    }

    const splitCheck = validateMcqPoolSplit(
      questions,
      exam.questionCount,
      exam.strategyType,
      exam.strategyConfig,
    );
    if (!splitCheck.valid) {
      return { success: false, error: splitCheck.error };
    }
  }

  try {
    await db.transaction(async (tx) => {
      await tx
        .update(mcqExamGroups)
        .set({ startTime: start, endTime: end })
        .where(
          and(
            eq(mcqExamGroups.examId, examId),
            eq(mcqExamGroups.groupId, groupId),
          ),
        );

      if (hasNewQuestions && questions) {
        await tx
          .delete(mcqQuestions)
          .where(
            and(
              eq(mcqQuestions.examId, examId),
              eq(mcqQuestions.groupId, groupId),
            ),
          );
        await tx
          .insert(mcqQuestions)
          .values(buildMcqQuestionRows(examId, questions, groupId));
      }

      await tx
        .update(mcqExams)
        .set({ updatedAt: new Date() })
        .where(eq(mcqExams.id, examId));
    });

    revalidateMcqPaths(examId);
    return { success: true };
  } catch (err) {
    console.error("[saveMcqSectionScheduleAndQb]", err);
    return {
      success: false,
      error: "Failed to save section schedule and question bank.",
    };
  }
}

export async function deleteMcqExam(examId: string) {
  await requireAdmin();
  try {
    await db.delete(mcqExams).where(eq(mcqExams.id, examId));
    revalidateMcqPaths(examId);
    return { success: true };
  } catch (err) {
    console.error("[deleteMcqExam]", err);
    return { success: false, error: "Failed to delete MCQ examination." };
  }
}

export async function scheduleMcqSection({
  examId,
  groupId,
  startTime,
  endTime,
}: {
  examId: string;
  groupId: string;
  startTime: string;
  endTime: string;
}): Promise<{ success: boolean; error?: string }> {
  const session = await requireFacultyOrAdmin();
  const isAdmin = session.user.role === "admin";

  const start = new Date(startTime);
  const end = new Date(endTime);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { success: false, error: "Valid start and end times are required." };
  }
  if (end <= start) {
    return { success: false, error: "End time must be after start time." };
  }

  if (!isAdmin) {
    const mapping = await db.query.mcqExamGroupFaculty.findFirst({
      where: and(
        eq(mcqExamGroupFaculty.examId, examId),
        eq(mcqExamGroupFaculty.groupId, groupId),
        eq(mcqExamGroupFaculty.facultyId, session.user.id),
      ),
    });
    if (!mapping) {
      return {
        success: false,
        error: "You are not assigned to schedule this section.",
      };
    }
  }

  try {
    await db
      .update(mcqExamGroups)
      .set({ startTime: start, endTime: end })
      .where(
        and(
          eq(mcqExamGroups.examId, examId),
          eq(mcqExamGroups.groupId, groupId),
        ),
      );

    revalidateMcqPaths(examId);
    return { success: true };
  } catch (err) {
    console.error("[scheduleMcqSection]", err);
    return { success: false, error: "Failed to update section schedule." };
  }
}

// ─── PR-71 Attendance Actions ─────────────────────────────────────────────────

async function resolveMcqAttendanceAccess(
  examId: string,
  filterGroupId?: string,
) {
  const session = await requireFacultyOrAdmin();
  const isAdmin = session.user.role === "admin";

  const exam = await db.query.mcqExams.findFirst({
    where: eq(mcqExams.id, examId),
    with: {
      groups: {
        with: {
          group: { columns: { id: true, name: true } },
        },
      },
      groupFaculty: true,
    },
  });

  if (!exam) {
    return { ok: false as const, error: "MCQ Exam not found." };
  }

  const assignedGroupIds = isAdmin
    ? exam.groups.map((g) => g.groupId)
    : exam.groupFaculty
        .filter((gf) => gf.facultyId === session.user.id)
        .map((gf) => gf.groupId);

  const uniqueGroupIds = Array.from(new Set(assignedGroupIds));
  if (uniqueGroupIds.length === 0) {
    return {
      ok: false as const,
      error: "No sections assigned for this MCQ exam.",
    };
  }

  let targetGroupIds = uniqueGroupIds;
  if (filterGroupId && filterGroupId !== "all") {
    if (!uniqueGroupIds.includes(filterGroupId)) {
      return {
        ok: false as const,
        error: "Access denied to the selected section.",
      };
    }
    targetGroupIds = [filterGroupId];
  }

  return {
    ok: true as const,
    exam,
    isAdmin,
    uniqueGroupIds,
    targetGroupIds,
  };
}

export async function getAvailableMcqSections(examId: string) {
  const access = await resolveMcqAttendanceAccess(examId);
  if (!access.ok) return [];

  const allowedSet = new Set(access.uniqueGroupIds);
  return access.exam.groups
    .filter((g) => allowedSet.has(g.groupId))
    .map((g) => ({
      id: g.groupId,
      name: g.group.name,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getMcqAttendance(
  examId: string,
  filterGroupId?: string,
): Promise<{
  success: boolean;
  data?: {
    attendancePosted: boolean;
    hasSavedSectionAttendance: boolean;
    students: {
      id: string;
      name: string;
      email: string;
      username: string | null;
      present: boolean;
    }[];
  };
  error?: string;
}> {
  try {
    const access = await resolveMcqAttendanceAccess(examId, filterGroupId);
    if (!access.ok) {
      return { success: false, error: access.error };
    }

    const members = await db.query.userGroupMembers.findMany({
      where: inArray(userGroupMembers.groupId, access.targetGroupIds),
      with: {
        user: {
          columns: {
            id: true,
            name: true,
            email: true,
            username: true,
            role: true,
          },
        },
      },
    });

    const studentMap = new Map<
      string,
      { id: string; name: string; email: string; username: string | null }
    >();

    for (const m of members) {
      if (
        m.user &&
        !studentMap.has(m.userId) &&
        m.user.role !== "admin" &&
        m.user.role !== "faculty"
      ) {
        studentMap.set(m.userId, {
          id: m.userId,
          name: m.user.name,
          email: m.user.email,
          username: m.user.username,
        });
      }
    }

    const studentIds = Array.from(studentMap.keys());
    let presentSet = new Set<string>();
    let hasSavedSectionAttendance = false;

    if (studentIds.length > 0) {
      const records = await db.query.mcqExamAttendance.findMany({
        where: and(
          eq(mcqExamAttendance.examId, examId),
          inArray(mcqExamAttendance.groupId, access.targetGroupIds),
          inArray(mcqExamAttendance.userId, studentIds),
        ),
      });
      hasSavedSectionAttendance = records.length > 0;
      presentSet = new Set(
        records.filter((r) => r.present).map((r) => r.userId),
      );
    }

    const students = Array.from(studentMap.values())
      .map((s) => ({
        ...s,
        present: presentSet.has(s.id),
      }))
      .sort((a, b) => {
        const keyA = (a.username || a.name).toLowerCase();
        const keyB = (b.username || b.name).toLowerCase();
        return keyA.localeCompare(keyB);
      });

    const targetGroups = access.exam.groups.filter((g) =>
      access.targetGroupIds.includes(g.groupId),
    );
    const attendancePosted =
      targetGroups.length > 0 && targetGroups.every((g) => g.attendancePosted);

    return {
      success: true,
      data: {
        attendancePosted,
        hasSavedSectionAttendance,
        students,
      },
    };
  } catch (err) {
    console.error("[getMcqAttendance]", err);
    return { success: false, error: "Failed to load MCQ attendance." };
  }
}

export async function saveMcqAttendance(params: {
  examId: string;
  presentStudentIds: string[];
  filterGroupId?: string;
  allStudentIds?: string[];
}): Promise<{ success: boolean; error?: string }> {
  try {
    const access = await resolveMcqAttendanceAccess(
      params.examId,
      params.filterGroupId,
    );
    if (!access.ok) {
      return { success: false, error: access.error };
    }

    const members = await db.query.userGroupMembers.findMany({
      where: inArray(userGroupMembers.groupId, access.targetGroupIds),
      with: {
        user: { columns: { id: true, role: true } },
      },
    });

    const allowedSet =
      params.allStudentIds && params.allStudentIds.length > 0
        ? new Set(params.allStudentIds)
        : null;

    const targetPairMap = new Map<
      string,
      { groupId: string; userId: string }
    >();
    for (const m of members) {
      if (!m.user || m.user.role === "admin" || m.user.role === "faculty") {
        continue;
      }
      if (allowedSet && !allowedSet.has(m.userId)) {
        continue;
      }
      targetPairMap.set(`${m.groupId}:${m.userId}`, {
        groupId: m.groupId,
        userId: m.userId,
      });
    }

    const targetPairs = Array.from(targetPairMap.values());
    const presentSet = new Set(params.presentStudentIds);

    if (targetPairs.length > 0) {
      await db
        .insert(mcqExamAttendance)
        .values(
          targetPairs.map(({ groupId, userId }) => ({
            examId: params.examId,
            groupId,
            userId,
            present: presentSet.has(userId),
            markedAt: new Date(),
          })),
        )
        .onConflictDoUpdate({
          target: [
            mcqExamAttendance.examId,
            mcqExamAttendance.groupId,
            mcqExamAttendance.userId,
          ],
          set: {
            present: sql`excluded.present`,
            markedAt: new Date(),
          },
        });
    }

    revalidateMcqPaths(params.examId);
    return { success: true };
  } catch (err) {
    console.error("[saveMcqAttendance]", err);
    return { success: false, error: "Failed to save MCQ attendance." };
  }
}

export async function postMcqAttendance(
  examId: string,
  filterGroupId?: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const access = await resolveMcqAttendanceAccess(examId, filterGroupId);
    if (!access.ok) {
      return { success: false, error: access.error };
    }

    await db
      .update(mcqExamGroups)
      .set({ attendancePosted: true })
      .where(
        and(
          eq(mcqExamGroups.examId, examId),
          inArray(mcqExamGroups.groupId, access.targetGroupIds),
        ),
      );

    revalidateMcqPaths(examId);
    return { success: true };
  } catch (err) {
    console.error("[postMcqAttendance]", err);
    return { success: false, error: "Failed to post MCQ attendance." };
  }
}

// ─── Submissions & Analytics Actions ─────────────────────────────────────────

export async function getMcqSubmissions({
  examId,
  groupId,
  search = "",
}: {
  examId: string;
  groupId?: string;
  search?: string;
}) {
  const access = await resolveMcqAttendanceAccess(examId, groupId);
  if (!access.ok) {
    return { success: false as const, error: access.error };
  }

  await finalizeExpiredMcqAttempts(examId);

  const members = await db.query.userGroupMembers.findMany({
    where: inArray(userGroupMembers.groupId, access.targetGroupIds),
    with: {
      group: { columns: { id: true, name: true } },
      user: {
        columns: {
          id: true,
          name: true,
          email: true,
          username: true,
          role: true,
        },
      },
    },
  });

  const studentGroupMap = new Map<
    string,
    {
      id: string;
      name: string;
      email: string;
      username: string | null;
      groupName: string;
    }
  >();

  for (const m of members) {
    if (m.user && m.user.role !== "admin" && m.user.role !== "faculty") {
      if (!studentGroupMap.has(m.userId)) {
        studentGroupMap.set(m.userId, {
          id: m.user.id,
          name: m.user.name,
          email: m.user.email,
          username: m.user.username,
          groupName: m.group.name,
        });
      }
    }
  }

  const studentIds = Array.from(studentGroupMap.keys());
  const attempts =
    studentIds.length > 0
      ? await db.query.mcqAttempts.findMany({
          where: and(
            eq(mcqAttempts.examId, examId),
            inArray(mcqAttempts.userId, studentIds),
          ),
          orderBy: [desc(mcqAttempts.completedAt), desc(mcqAttempts.createdAt)],
        })
      : [];

  const attemptByUser = new Map(attempts.map((a) => [a.userId, a]));

  const q = search.trim().toLowerCase();
  const rows = Array.from(studentGroupMap.values())
    .filter((s) => {
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        Boolean(s.username?.toLowerCase().includes(q)) ||
        s.groupName.toLowerCase().includes(q)
      );
    })
    .map((student) => {
      const attempt = attemptByUser.get(student.id);
      return {
        attemptId: attempt?.id ?? null,
        userId: student.id,
        name: student.name,
        email: student.email,
        username: student.username,
        groupName: student.groupName,
        status: attempt?.status ?? "not_started",
        score: attempt?.score ?? 0,
        correctCount: attempt?.correctCount ?? 0,
        totalQuestions:
          attempt?.assignedQuestions.length ?? access.exam.questionCount,
        totalMarks: Number(
          (access.exam.questionCount * access.exam.marksPerQuestion).toFixed(2),
        ),
        malpracticeCount: attempt?.malpracticeCount ?? 0,
        isTerminated: attempt?.isTerminated ?? false,
        startedAt: attempt?.startedAt ?? null,
        completedAt: attempt?.completedAt ?? null,
      };
    })
    .sort((a, b) => {
      if (a.status === "completed" && b.status !== "completed") return -1;
      if (a.status !== "completed" && b.status === "completed") return 1;
      if (b.score !== a.score) return b.score - a.score;
      return (a.username || a.name).localeCompare(b.username || b.name);
    });

  const completedAttempts = rows.filter((r) => r.status === "completed");
  const avgScore =
    completedAttempts.length > 0
      ? Number(
          (
            completedAttempts.reduce((sum, r) => sum + r.score, 0) /
            completedAttempts.length
          ).toFixed(2),
        )
      : 0;

  return {
    success: true as const,
    examTitle: access.exam.title,
    totalMarks: Number(
      (access.exam.questionCount * access.exam.marksPerQuestion).toFixed(2),
    ),
    stats: {
      totalStudents: rows.length,
      completed: completedAttempts.length,
      inProgress: rows.filter((r) => r.status === "in_progress").length,
      notStarted: rows.filter((r) => r.status === "not_started").length,
      terminated: rows.filter((r) => r.isTerminated).length,
      avgScore,
    },
    rows,
  };
}

export async function deleteMcqAttempt(attemptId: string) {
  const session = await requireFacultyOrAdmin();
  const isAdmin = session.user.role === "admin";

  const attempt = await db.query.mcqAttempts.findFirst({
    where: eq(mcqAttempts.id, attemptId),
  });
  if (!attempt) {
    return { success: false, error: "Attempt not found." };
  }

  if (!isAdmin) {
    const access = await resolveMcqAttendanceAccess(attempt.examId);
    if (!access.ok) {
      return { success: false, error: access.error };
    }
    const member = await db.query.userGroupMembers.findFirst({
      where: and(
        eq(userGroupMembers.userId, attempt.userId),
        inArray(userGroupMembers.groupId, access.uniqueGroupIds),
      ),
    });
    if (!member) {
      return {
        success: false,
        error: "Student does not belong to your assigned section.",
      };
    }
  }

  await db.delete(mcqAttempts).where(eq(mcqAttempts.id, attemptId));
  revalidateMcqPaths(attempt.examId);
  return { success: true };
}

export async function getMcqAttemptMalpracticeEvents(attemptId: string) {
  const session = await requireFacultyOrAdmin();
  const attempt = await db.query.mcqAttempts.findFirst({
    where: eq(mcqAttempts.id, attemptId),
    with: {
      malpracticeEvents: {
        orderBy: [desc(mcqMalpracticeEvents.createdAt)],
      },
    },
  });

  if (!attempt) return [];
  if (session.user.role !== "admin") {
    const access = await resolveMcqAttendanceAccess(attempt.examId);
    if (!access.ok) return [];
    const member = await db.query.userGroupMembers.findFirst({
      where: and(
        eq(userGroupMembers.userId, attempt.userId),
        inArray(userGroupMembers.groupId, access.uniqueGroupIds),
      ),
      columns: { id: true },
    });
    if (!member) return [];
  }

  return attempt.malpracticeEvents;
}
