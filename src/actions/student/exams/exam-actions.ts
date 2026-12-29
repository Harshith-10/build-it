"use server";

import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import {
  collectionQuestions,
  examAssignments,
  examAttendance,
  examCollections,
  examGroups,
  exams,
  questions,
  type StrategyConfig,
  type StrategyConfigMap,
  userGroupMembers,
} from "@/db/schema";
import { auth } from "@/lib/auth";
import {
  type AssignedExamPart,
  type CodingAssessmentPart,
  computePartTotalMarks,
  getMultiPartStrategyParts,
  isExternalBestOfOnePart,
  roundMarks,
} from "@/lib/coding-parts";
import {
  getExpiredAssignmentCompletedAt,
  getLatestEffectiveEndTime,
} from "@/lib/exam";
import {
  checkExternalAssessmentAttendanceAccess,
  isStudentIndividuallyAssigned,
} from "@/lib/external-attendance";
import {
  generateShieldItChallenge,
  verifyShieldItSignature,
  type ShieldItSignaturePayload,
} from "@/lib/shieldit/shieldit-verifier";

export async function getShieldItExamChallenge(examId?: string): Promise<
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

export async function initializeExamSession(
  examId: string,
  pin?: string,
  shielditPayload?: ShieldItSignaturePayload | null,
) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    redirect("/auth/sign-in");
  }

  if (session.user.role !== "student") {
    return {
      success: false,
      error: "Only students are authorized to attempt assessments.",
    };
  }

  const userId = session.user.id;

  // 0. Optional / Configurable ShieldIt HMAC Handshake Verification
  const examRecord = await db.query.exams.findFirst({
    where: eq(exams.id, examId),
    columns: {
      id: true,
      assessmentType: true,
      attendancePosted: true,
      strategyConfig: true,
      requireShieldIt: true,
      durationMinutes: true,
      startTime: true,
      endTime: true,
    },
  });
  const isMasterEnabled = process.env.NEXT_PUBLIC_ENABLE_SHIELDIT !== "false";
  const isShieldItRequired = isMasterEnabled && (examRecord?.requireShieldIt ?? true);

  if (isShieldItRequired && (process.env.REQUIRE_SHIELDIT_HMAC === "true" || shielditPayload)) {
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

  try {
    // 1. Check for existing assignment (Idempotency)
    const existingAssignment = await db.query.examAssignments.findFirst({
      where: and(
        eq(examAssignments.userId, userId),
        eq(examAssignments.examId, examId),
      ),
    });

    if (existingAssignment) {
      // Block if exam was already submitted/completed
      if (existingAssignment.status === "completed") {
        return {
          success: false,
          error: "You have already submitted this exam. You cannot restart it.",
        };
      }

      if (existingAssignment.status === "in_progress" && examRecord) {
        let fallbackEndTime: Date | null = examRecord.endTime;

        // Only resolve per-group slot overrides when `startedAt` is missing.
        if (!existingAssignment.startedAt) {
          const userMemberships = await db.query.userGroupMembers.findMany({
            where: eq(userGroupMembers.userId, userId),
            columns: { groupId: true },
          });
          const userGroupIds = userMemberships.map((m) => m.groupId);
          if (userGroupIds.length > 0) {
            const slots = await db.query.examGroups.findMany({
              where: and(
                eq(examGroups.examId, examId),
                inArray(examGroups.groupId, userGroupIds),
              ),
              columns: { endTime: true },
            });
            fallbackEndTime = getLatestEffectiveEndTime(
              examRecord.endTime,
              slots.map((s) => s.endTime),
            );
          }
        }

        const completedAt = getExpiredAssignmentCompletedAt({
          startedAt: existingAssignment.startedAt,
          durationMinutes: examRecord.durationMinutes,
          fallbackEndTime,
        });
        if (completedAt) {
          await db
            .update(examAssignments)
            .set({
              status: "completed",
              completedAt,
            })
            .where(
              and(
                eq(examAssignments.id, existingAssignment.id),
                eq(examAssignments.status, "in_progress"),
              ),
            );
          return {
            success: false,
            error: "Your exam session has expired and has been closed.",
          };
        }
      }

      if (examRecord?.assessmentType === "external_assessment") {
        const attendanceAccess = await checkExternalAssessmentAttendanceAccess(
          examRecord,
          userId,
        );
        if (!attendanceAccess.allowed) {
          return {
            success: false,
            error:
              attendanceAccess.reason === "not_posted"
                ? "Attendance has not been posted by your faculty yet."
                : "Attendance Lockout: You are not marked present for this external assessment.",
          };
        }
      }

      return {
        success: true,
        assignmentId: existingAssignment.id,
        questionIds: existingAssignment.assignedQuestionIds,
      };
    }

    // 2. Access Control: Check Exam Group Slots or Individual Assignment (External)
    const userMemberships = await db.query.userGroupMembers.findMany({
      where: eq(userGroupMembers.userId, userId),
    });
    const userGroupIds = userMemberships.map((m) => m.groupId);

    const relevantSlots =
      userGroupIds.length > 0
        ? await db.query.examGroups.findMany({
            where: and(
              eq(examGroups.examId, examId),
              inArray(examGroups.groupId, userGroupIds),
            ),
            with: {
              exam: true,
            },
          })
        : [];

    const now = new Date();
    let examData: (typeof relevantSlots)[number]["exam"] | null = null;
    let activePin: string | null = null;

    if (relevantSlots.length > 0) {
      let activeSlot: (typeof relevantSlots)[number] | null = null;
      for (const slot of relevantSlots) {
        const startTime = slot.startTime ?? slot.exam.startTime;
        const endTime = slot.endTime ?? slot.exam.endTime;
        if (now >= startTime && now <= endTime) {
          activeSlot = slot;
          break;
        }
      }
      if (!activeSlot) {
        throw new Error(
          "Access Denied: The exam is not currently active for your group slot.",
        );
      }
      examData = activeSlot.exam;
      activePin = activeSlot.pin;
    } else if (examRecord && isStudentIndividuallyAssigned(examRecord, userId)) {
      const fullExam = await db.query.exams.findFirst({
        where: eq(exams.id, examId),
      });
      if (!fullExam) {
        throw new Error("Exam not found.");
      }
      if (now < fullExam.startTime || now > fullExam.endTime) {
        throw new Error(
          "Access Denied: This external assessment is not currently active.",
        );
      }
      examData = fullExam;
    } else if (userGroupIds.length === 0) {
      throw new Error("Access Denied: You are not a member of any group.");
    } else {
      throw new Error(
        "Access Denied: This exam is not assigned to your group.",
      );
    }

    // 3. Attendance Lockout Check
    if (examData.assessmentType === "external_assessment") {
      const attendanceAccess = await checkExternalAssessmentAttendanceAccess(
        examData,
        userId,
      );
      if (!attendanceAccess.allowed) {
        return {
          success: false,
          error:
            attendanceAccess.reason === "not_posted"
              ? "Attendance Pending: Your faculty has not posted attendance for this external assessment yet."
              : "Attendance Lockout: You are not marked present for this external assessment.",
        };
      }
    } else if (examData.attendancePosted) {
      const attendance = await db.query.examAttendance.findFirst({
        where: and(
          eq(examAttendance.examId, examId),
          eq(examAttendance.userId, userId),
        ),
      });

      if (attendance && !attendance.present) {
        return {
          success: false,
          error: "Attendance Lockout: You have been marked absent for this exam. You cannot attempt this exam.",
        };
      }
    }

    // PIN Validation
    if (activePin) {
      if (!pin) {
        return {
          success: false,
          error: "Exam PIN is required.",
        };
      }
      if (activePin !== pin.trim()) {
        return {
          success: false,
          error: "Invalid Exam PIN. Please check with your proctor.",
        };
      }
    }

    // 3. Question Selection
    const { strategyType } = examData;
    const { strategyConfig } = examData;

    const multiParts = getMultiPartStrategyParts(strategyType, strategyConfig);

    let questionIds: string[] = [];
    let assignedParts: AssignedExamPart[] | null = null;

    if (multiParts && multiParts.length > 0) {
      const generated = await generateMultiPartExamQuestions(
        multiParts,
        examData.assessmentType === "external_assessment",
      );
      assignedParts = generated.assignedParts;
      questionIds = generated.questionIds;
    } else {
      questionIds = await generateExamQuestions(
        examId,
        strategyType,
        strategyConfig,
      );
    }

    if (questionIds.length === 0) {
      throw new Error(
        "System Error: Not enough questions in the bank to generate an exam.",
      );
    }

    // 4. Create Assignment
    const [newAssignment] = await db
      .insert(examAssignments)
      .values({
        userId,
        examId,
        assignedQuestionIds: questionIds,
        assignedParts,
        startedAt: new Date(),
        status: "in_progress",
      })
      .returning();

    return {
      success: true,
      assignmentId: newAssignment.id,
      questionIds: newAssignment.assignedQuestionIds,
    };
  } catch (error) {
    console.error("Exam Initialization Error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to start exam",
    };
  }
}

export async function generateExamQuestions(
  examId: string,
  strategyType: keyof StrategyConfigMap,
  strategyConfig: StrategyConfig | null,
) {
  // Check if exam has specific collections assigned
  const linkedCollections = await db.query.examCollections.findMany({
    where: eq(examCollections.examId, examId),
    with: {
      collection: {
        with: {
          questions: true,
        },
      },
    },
  });

  let allowedQuestionIds: string[] = [];
  if (linkedCollections.length > 0) {
    // Use questions from collections
    const allowedIds = linkedCollections.flatMap((ec) =>
      ec.collection.questions.map((cq) => cq.questionId),
    );
    allowedQuestionIds = Array.from(new Set(allowedIds));

    if (allowedQuestionIds.length === 0) {
      throw new Error("Configuration Error: Assigned collections are empty.");
    }
  }

  let randomQuestions: { id: string }[] = [];

  if (strategyType === "fixed_set") {
    const config = strategyConfig as StrategyConfigMap["fixed_set"] | null;
    const configuredIds = Array.isArray(config?.questionIds)
      ? Array.from(
          new Set(
            config.questionIds.filter(
              (id): id is string =>
                typeof id === "string" && id.trim().length > 0,
            ),
          ),
        )
      : [];

    if (configuredIds.length > 0) {
      const targetIds =
        allowedQuestionIds.length > 0
          ? configuredIds.filter((id) => allowedQuestionIds.includes(id))
          : configuredIds;

      if (targetIds.length !== configuredIds.length) {
        throw new Error(
          `Configuration Error: Some fixed-set questions are no longer in the assigned collections (${targetIds.length}/${configuredIds.length} available).`,
        );
      }

      const foundRows = await db
        .select({ id: questions.id })
        .from(questions)
        .where(inArray(questions.id, targetIds));
      const foundSet = new Set(foundRows.map((r) => r.id));

      if (foundSet.size !== targetIds.length) {
        throw new Error(
          `Configuration Error: Some fixed-set questions are missing (${foundSet.size}/${targetIds.length} available).`,
        );
      }

      // Preserve configured questionIds order
      randomQuestions = targetIds.map((id) => ({ id }));
    } else if (allowedQuestionIds.length > 0) {
      // Legacy fallback only when no explicit questionIds were configured
      randomQuestions = await db
        .select({ id: questions.id })
        .from(questions)
        .where(inArray(questions.id, allowedQuestionIds));
    } else {
      throw new Error(
        "Configuration Error: Fixed-set assessment has no questions or collections configured.",
      );
    }
  } else if (strategyType === "difficulty_mix" || strategyType === "lab_external") {
    const config = strategyConfig as StrategyConfigMap["difficulty_mix"] | null;
    const isLabExternal = strategyType === "lab_external";
    const easy = isLabExternal ? 2 : (config?.easy || 0);
    const medium = isLabExternal ? 2 : (config?.medium || 0);
    const hard = isLabExternal ? 1 : (config?.hard || 0);

    const fetchByDifficulty = async (
      diff: "easy" | "medium" | "hard",
      count: number,
    ) => {
      if (count <= 0) return [];
      const conditions: any[] = [eq(questions.difficulty, diff)];
      if (allowedQuestionIds.length > 0) {
        conditions.push(inArray(questions.id, allowedQuestionIds));
      }

      return db
        .select({ id: questions.id })
        .from(questions)
        .where(and(...conditions))
        .orderBy(sql`RANDOM()`)
        .limit(count);
    };

    const [easyQs, mediumQs, hardQs] = await Promise.all([
      fetchByDifficulty("easy", easy),
      fetchByDifficulty("medium", medium),
      fetchByDifficulty("hard", hard),
    ]);

    randomQuestions = [...easyQs, ...mediumQs, ...hardQs];
  } else {
    // "random_n" or default fallback
    const config = strategyConfig as StrategyConfigMap["random_n"] | null;
    const count = config?.count ?? 3;
    const conditions: any[] = [];
    if (allowedQuestionIds.length > 0) {
      conditions.push(inArray(questions.id, allowedQuestionIds));
    }

    const query = db
      .select({ id: questions.id })
      .from(questions)
      .orderBy(sql`RANDOM()`)
      .limit(count);

    if (conditions.length > 0) {
      randomQuestions = await query.where(and(...conditions));
    } else {
      randomQuestions = await query;
    }
  }

  return randomQuestions.map((q) => q.id);
}

export async function generateMultiPartExamQuestions(
  parts: CodingAssessmentPart[],
  isExternalAssessment = false,
): Promise<{
  assignedParts: AssignedExamPart[];
  questionIds: string[];
}> {
  const allCollectionIds = Array.from(
    new Set(parts.flatMap((p) => p.collectionIds || [])),
  );

  if (allCollectionIds.length === 0) {
    throw new Error("Configuration Error: No collections assigned to parts.");
  }

  const collectionRows = await db
    .select({
      collectionId: collectionQuestions.collectionId,
      questionId: collectionQuestions.questionId,
    })
    .from(collectionQuestions)
    .where(inArray(collectionQuestions.collectionId, allCollectionIds));

  const questionIdsByCollection = new Map<string, string[]>();
  for (const row of collectionRows) {
    const list = questionIdsByCollection.get(row.collectionId) || [];
    list.push(row.questionId);
    questionIdsByCollection.set(row.collectionId, list);
  }

  const getAllowedIdsForPart = (part: CodingAssessmentPart) => {
    const set = new Set<string>();
    for (const cid of part.collectionIds) {
      for (const qid of questionIdsByCollection.get(cid) || []) {
        set.add(qid);
      }
    }
    return Array.from(set);
  };

  const usedQuestionIds = new Set<string>();
  const drawnByPartId = new Map<string, AssignedExamPart>();

  // 1. Reserve fixed_set parts first so random/difficulty draws never steal fixed questions
  for (const part of parts) {
    if (part.strategyType !== "fixed_set") continue;
    const allowedSet = new Set(getAllowedIdsForPart(part));
    const configuredIds = part.questionIds || [];
    const requestedIds: string[] = [];

    for (const id of configuredIds) {
      if (allowedSet.has(id) && !usedQuestionIds.has(id)) {
        usedQuestionIds.add(id);
        requestedIds.push(id);
      }
    }

    if (
      requestedIds.length === 0 ||
      requestedIds.length !== configuredIds.length
    ) {
      throw new Error(
        `Configuration Error: Fixed questions for "${part.title}" are missing, removed from collections, or duplicated across parts (${requestedIds.length}/${configuredIds.length} available).`,
      );
    }

    const partMarks = computePartTotalMarks(part);
    const partIndex = parts.indexOf(part);
    const perQuestion = isExternalBestOfOnePart(
      part,
      partIndex,
      isExternalAssessment,
    )
      ? partMarks
      : partMarks / requestedIds.length;

    drawnByPartId.set(part.id, {
      partId: part.id,
      title: part.title,
      strategyType: part.strategyType,
      totalMarks: partMarks,
      questions: requestedIds.map((qId) => ({
        questionId: qId,
        maxMarks: roundMarks(perQuestion),
      })),
    });
  }

  // 2. Draw difficulty_mix parts (excluding already used questions across parts)
  for (const part of parts) {
    if (part.strategyType !== "difficulty_mix") continue;
    const allowedIds = getAllowedIdsForPart(part);
    if (allowedIds.length === 0) {
      throw new Error(
        `Configuration Error: Collections for "${part.title}" are empty.`,
      );
    }

    const drawDifficulty = async (
      diff: "easy" | "medium" | "hard",
      count: number,
      marksPerQ: number,
    ) => {
      if (count <= 0) return [];
      const exclude = Array.from(usedQuestionIds);
      const conditions = [
        eq(questions.difficulty, diff),
        inArray(questions.id, allowedIds),
      ];
      if (exclude.length > 0) {
        conditions.push(notInArray(questions.id, exclude));
      }

      const rows = await db
        .select({ id: questions.id })
        .from(questions)
        .where(and(...conditions))
        .orderBy(sql`RANDOM()`)
        .limit(count);

      if (rows.length < count) {
        throw new Error(
          `Not enough unique ${diff} questions available for "${part.title}".`,
        );
      }

      return rows.map((r) => {
        usedQuestionIds.add(r.id);
        return {
          questionId: r.id,
          maxMarks: roundMarks(marksPerQ),
        };
      });
    };

    const easyQs = await drawDifficulty(
      "easy",
      part.easy || 0,
      part.easyMarks || 0,
    );
    const mediumQs = await drawDifficulty(
      "medium",
      part.medium || 0,
      part.mediumMarks || 0,
    );
    const hardQs = await drawDifficulty(
      "hard",
      part.hard || 0,
      part.hardMarks || 0,
    );

    const combined = [...easyQs, ...mediumQs, ...hardQs];
    const partMarks = computePartTotalMarks(part);

    drawnByPartId.set(part.id, {
      partId: part.id,
      title: part.title,
      strategyType: part.strategyType,
      totalMarks: partMarks,
      questions: combined,
    });
  }

  // 3. Draw random_n parts (excluding already used questions across parts)
  for (const part of parts) {
    if (part.strategyType !== "random_n") continue;
    const allowedIds = getAllowedIdsForPart(part);
    const count = part.count || 0;

    if (allowedIds.length === 0 || count <= 0) {
      throw new Error(
        `Configuration Error: "${part.title}" has no questions configured.`,
      );
    }

    const exclude = Array.from(usedQuestionIds);
    const conditions = [inArray(questions.id, allowedIds)];
    if (exclude.length > 0) {
      conditions.push(notInArray(questions.id, exclude));
    }

    const rows = await db
      .select({ id: questions.id })
      .from(questions)
      .where(and(...conditions))
      .orderBy(sql`RANDOM()`)
      .limit(count);

    if (rows.length < count) {
      throw new Error(
        `Not enough unique questions available for "${part.title}".`,
      );
    }

    for (const r of rows) {
      usedQuestionIds.add(r.id);
    }

    const partMarks = computePartTotalMarks(part);
    const partIndex = parts.indexOf(part);
    const perQuestion = isExternalBestOfOnePart(
      part,
      partIndex,
      isExternalAssessment,
    )
      ? partMarks
      : partMarks / rows.length;

    drawnByPartId.set(part.id, {
      partId: part.id,
      title: part.title,
      strategyType: part.strategyType,
      totalMarks: partMarks,
      questions: rows.map((r) => ({
        questionId: r.id,
        maxMarks: roundMarks(perQuestion),
      })),
    });
  }

  // Reconstruct in original part order
  const assignedParts: AssignedExamPart[] = [];
  for (const part of parts) {
    const drawn = drawnByPartId.get(part.id);
    if (drawn) {
      assignedParts.push(drawn);
    }
  }

  const questionIds = assignedParts.flatMap((p) =>
    p.questions.map((q) => q.questionId),
  );

  return { assignedParts, questionIds };
}
