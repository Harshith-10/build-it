"use server";

import { and, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { examAssignments, submissions } from "@/db/schema/assignments";
import { user } from "@/db/schema/auth";
import type { GradingConfigMap, StrategyConfig } from "@/db/schema/exams";
import { examGroupFaculty, examGroups, exams } from "@/db/schema/exams";
import { userGroups } from "@/db/schema/groups";
import { labGroupFaculty, labs } from "@/db/schema/labs";
import {
  collectionQuestions,
  examCollections,
  questionCollections,
} from "@/db/schema/question-collections";
import { questions } from "@/db/schema/questions";
import { requireAdmin, requireFacultyOrAdmin } from "@/lib/auth-access";
import {
  ASSESSMENT_CATEGORIES,
  type AssessmentCategory,
} from "@/lib/assessments";
import {
  type CodingAssessmentPart,
  type ExternalIndividualAssignment,
  getAttendancePostedScopesFromConfig,
  getIndividualAssignmentsFromConfig,
  validateCodingAssessmentParts,
} from "@/lib/coding-parts";
import {
  buildExternalAssessmentCdcReportData,
  buildExternalAssessmentExcelReport,
} from "@/lib/external-reports";

function deriveAssessmentStatus(
  startTime: Date | null,
  endTime: Date | null,
): "upcoming" | "active" | "ended" {
  const now = new Date();
  if (!startTime || now < startTime) return "upcoming";
  if (!endTime || now <= endTime) return "active";
  return "ended";
}

export async function getAssessmentsSummary() {
  await requireAdmin();

  const allAssessments = await db.query.exams.findMany({
    where: inArray(exams.assessmentType, ASSESSMENT_CATEGORIES),
    columns: {
      id: true,
      assessmentType: true,
      startTime: true,
      endTime: true,
    },
  });

  const summary = {
    labAssessments: { total: 0, active: 0, upcoming: 0, ended: 0 },
    codingAssessments: { total: 0, active: 0, upcoming: 0, ended: 0 },
    externalAssessments: { total: 0, active: 0, upcoming: 0, ended: 0 },
  };

  for (const item of allAssessments) {
    const status = deriveAssessmentStatus(item.startTime, item.endTime);
    const key =
      item.assessmentType === "lab_assessment"
        ? "labAssessments"
        : item.assessmentType === "coding_assessment"
          ? "codingAssessments"
          : "externalAssessments";

    summary[key].total += 1;
    if (status === "active") summary[key].active += 1;
    else if (status === "upcoming") summary[key].upcoming += 1;
    else if (status === "ended") summary[key].ended += 1;
  }

  return summary;
}

export async function getAssessments({
  type,
  search = "",
  labId,
}: {
  type: AssessmentCategory;
  search?: string;
  labId?: string;
}) {
  await requireAdmin();

  const searchClause = search
    ? or(ilike(exams.title, `%${search}%`))
    : undefined;

  const typeClause = eq(exams.assessmentType, type);
  const labClause = labId ? eq(exams.labId, labId) : undefined;

  const items = await db.query.exams.findMany({
    where: and(typeClause, searchClause, labClause),
    orderBy: [desc(exams.createdAt)],
    with: {
      lab: {
        columns: {
          id: true,
          name: true,
          code: true,
        },
      },
      groups: {
        with: {
          group: {
            columns: {
              id: true,
              name: true,
              description: true,
            },
          },
        },
      },
      groupFaculty: {
        with: {
          faculty: {
            columns: {
              id: true,
              name: true,
              email: true,
              username: true,
            },
          },
          group: {
            columns: {
              id: true,
              name: true,
            },
          },
        },
      },
      collections: {
        with: {
          collection: {
            columns: {
              id: true,
              title: true,
              description: true,
            },
          },
        },
      },
    },
  });

  // Calculate submission counts for each assessment
  const assessmentIds = items.map((i) => i.id);
  const submissionCounts: Record<string, number> = {};

  if (assessmentIds.length > 0) {
    const countRows = await db
      .select({
        examId: examAssignments.examId,
        count: sql<number>`count(distinct ${examAssignments.id})`,
      })
      .from(examAssignments)
      .where(inArray(examAssignments.examId, assessmentIds))
      .groupBy(examAssignments.examId);

    for (const row of countRows) {
      submissionCounts[row.examId] = Number(row.count) || 0;
    }
  }

  return items.map((item) => {
    const status = deriveAssessmentStatus(item.startTime, item.endTime);
    const now = new Date();
    const hasActiveSlot = item.groups.some((g) => {
      const s = g.startTime ?? item.startTime;
      const e = g.endTime ?? item.endTime;
      return Boolean(s && e && now >= s && now <= e);
    });
    const submissionsCount = submissionCounts[item.id] || 0;

    return {
      ...item,
      status,
      isOngoing: status === "active" || hasActiveSlot,
      hasAttempts: submissionsCount > 0,
      submissionsCount,
      assignedFacultyCount: new Set(item.groupFaculty.map((gf) => gf.facultyId))
        .size,
      assignedGroupsCount: item.groups.length,
    };
  });
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getAssessmentFolder(folderId: string) {
  await requireFacultyOrAdmin();
  if (!UUID_RE.test(folderId)) return null;

  return db.query.labs.findFirst({
    where: eq(labs.id, folderId),
    columns: {
      id: true,
      name: true,
      code: true,
      semester: true,
      description: true,
      branch: true,
    },
  });
}

export async function getAssessment(id: string) {
  await requireAdmin();
  if (!UUID_RE.test(id)) return null;

  const item = await db.query.exams.findFirst({
    where: eq(exams.id, id),
    with: {
      lab: true,
      groups: {
        with: {
          group: true,
        },
      },
      groupFaculty: {
        with: {
          faculty: {
            columns: {
              id: true,
              name: true,
              email: true,
              username: true,
            },
          },
          group: true,
        },
      },
      collections: {
        with: {
          collection: true,
        },
      },
    },
  });

  if (!item) return null;

  const [attemptCountRow] = await db
    .select({ count: sql<number>`count(*)` })
    .from(examAssignments)
    .where(eq(examAssignments.examId, id));

  const status = deriveAssessmentStatus(item.startTime, item.endTime);
  const now = new Date();
  const hasActiveSlot = item.groups.some((g) => {
    const s = g.startTime ?? item.startTime;
    const e = g.endTime ?? item.endTime;
    return Boolean(s && e && now >= s && now <= e);
  });

  return {
    ...item,
    status,
    isOngoing: status === "active" || hasActiveSlot,
    hasAttempts: (Number(attemptCountRow?.count) || 0) > 0,
  };
}

export async function getQuestionsForCollections(collectionIds: string[]) {
  await requireAdmin();

  const validIds = Array.from(
    new Set(
      (collectionIds || []).filter(
        (id): id is string => typeof id === "string" && UUID_RE.test(id),
      ),
    ),
  );

  if (validIds.length === 0) {
    return [];
  }

  const rows = await db
    .select({
      id: questions.id,
      title: questions.title,
      difficulty: questions.difficulty,
      collectionId: collectionQuestions.collectionId,
    })
    .from(collectionQuestions)
    .innerJoin(questions, eq(collectionQuestions.questionId, questions.id))
    .where(inArray(collectionQuestions.collectionId, validIds));

  const byQuestion = new Map<
    string,
    {
      id: string;
      title: string;
      difficulty: "easy" | "medium" | "hard";
      collectionIds: string[];
    }
  >();

  for (const r of rows) {
    const existing = byQuestion.get(r.id);
    if (existing) {
      if (!existing.collectionIds.includes(r.collectionId)) {
        existing.collectionIds.push(r.collectionId);
      }
    } else {
      byQuestion.set(r.id, {
        id: r.id,
        title: r.title,
        difficulty: r.difficulty,
        collectionIds: [r.collectionId],
      });
    }
  }

  return Array.from(byQuestion.values()).sort((a, b) =>
    a.title.localeCompare(b.title),
  );
}

export type UpsertAssessmentInput = {
  id?: string;
  title: string;
  description?: string | null;
  assessmentType: AssessmentCategory;
  labId?: string | null;
  durationMinutes?: number;
  startTime?: string | Date | null;
  endTime?: string | Date | null;
  totalMarks?: number;
  questionCount?: number;
  requiresPin?: boolean;
  requireShieldIt?: boolean;
  strategyType?:
    | "random_n"
    | "fixed_set"
    | "difficulty_mix"
    | "lab_external"
    | "multi_part";
  strategyConfig?: StrategyConfig | null;
  gradingStrategy?:
    | "linear"
    | "difficulty_based"
    | "count_based"
    | "lab_external"
    | "multi_part";
  gradingConfig?: GradingConfigMap[keyof GradingConfigMap] | null;
  parts?: CodingAssessmentPart[];
  individualAssignments?: ExternalIndividualAssignment[];
  // Group assignments with faculty mappings
  groupAssignments?: {
    groupId: string;
    facultyIds: string[];
  }[];
  // Optional pre-scheduled windows if admin wants to set them (faculty can also set/update)
  groupSlots?: {
    groupId: string;
    startTime?: string | null;
    endTime?: string | null;
    pin?: string | null;
  }[];
};

export async function upsertAssessment(data: UpsertAssessmentInput) {
  const session = await requireAdmin();

  try {
    if (!data.title || !data.title.trim()) {
      return { success: false, error: "Assessment title is required" };
    }

    let assessmentId = data.id;

    const defaultStartTime = data.startTime
      ? new Date(data.startTime)
      : new Date();
    const defaultEndTime = data.endTime
      ? new Date(data.endTime)
      : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days active window

    let effectiveStrategyType:
      | "random_n"
      | "fixed_set"
      | "difficulty_mix"
      | "lab_external"
      | "multi_part" = data.strategyType || "random_n";
    let effectiveStrategyConfig: StrategyConfig | null =
      data.strategyConfig ?? null;
    let effectiveGradingStrategy:
      | "linear"
      | "difficulty_based"
      | "count_based"
      | "lab_external"
      | "multi_part" = data.gradingStrategy || "linear";
    let effectiveGradingConfig: GradingConfigMap[keyof GradingConfigMap] =
      data.gradingConfig || {
        totalMarks: Number(data.totalMarks) || 100,
      };

    const existing = assessmentId
      ? await db.query.exams.findFirst({
          where: eq(exams.id, assessmentId),
          with: {
            groups: true,
          },
        })
      : null;

    if (assessmentId && !existing) {
      return { success: false, error: "Assessment not found" };
    }

    let isLockedCodingAssessment = false;
    let lockReasonMessage = "";
    if (
      existing &&
      (existing.assessmentType === "coding_assessment" ||
        existing.assessmentType === "external_assessment")
    ) {
      const now = new Date();
      const isGloballyOngoing =
        now >= existing.startTime && now <= existing.endTime;
      const hasActiveSlot = existing.groups.some((g) => {
        const s = g.startTime ?? existing.startTime;
        const e = g.endTime ?? existing.endTime;
        return Boolean(s && e && now >= s && now <= e);
      });
      const [attemptRow] = await db
        .select({ count: sql<number>`count(*)` })
        .from(examAssignments)
        .where(eq(examAssignments.examId, existing.id));
      const hasAttempts = (Number(attemptRow?.count) || 0) > 0;

      if (isGloballyOngoing || hasActiveSlot || hasAttempts) {
        isLockedCodingAssessment = true;
        lockReasonMessage =
          isGloballyOngoing || hasActiveSlot
            ? "Parts cannot be modified while the assessment is ongoing."
            : "Parts cannot be modified after students have already started this assessment.";
      }
    }

    const partsInput = data.parts;
    const isMultiPartCoding =
      (data.assessmentType === "coding_assessment" ||
        data.assessmentType === "external_assessment") &&
      Array.isArray(partsInput) &&
      partsInput.length > 0;

    if (isMultiPartCoding && partsInput) {
      const validation = validateCodingAssessmentParts(partsInput);
      if (!validation.valid) {
        return { success: false, error: validation.error };
      }

      const { normalizedParts, totalMarks, allCollectionIds } = validation;

      // Verify unique question pool sufficiency across all parts (no cross-part duplicates)
      const poolRows = await db
        .select({
          questionId: collectionQuestions.questionId,
          collectionId: collectionQuestions.collectionId,
          difficulty: questions.difficulty,
        })
        .from(collectionQuestions)
        .innerJoin(questions, eq(collectionQuestions.questionId, questions.id))
        .where(inArray(collectionQuestions.collectionId, allCollectionIds));

      const questionsByCollection = new Map<
        string,
        Map<string, "easy" | "medium" | "hard">
      >();
      for (const row of poolRows) {
        let map = questionsByCollection.get(row.collectionId);
        if (!map) {
          map = new Map();
          questionsByCollection.set(row.collectionId, map);
        }
        map.set(row.questionId, row.difficulty);
      }

      const usedPoolIds = new Set<string>();

      // 1. Reserve fixed_set parts first and ensure each question belongs to that part's collections
      for (const part of normalizedParts) {
        if (part.strategyType !== "fixed_set") continue;
        const partAllowedIds = new Set<string>();
        for (const cid of part.collectionIds) {
          const colMap = questionsByCollection.get(cid);
          if (colMap) {
            for (const qId of colMap.keys()) partAllowedIds.add(qId);
          }
        }
        for (const qId of part.questionIds || []) {
          if (!partAllowedIds.has(qId)) {
            return {
              success: false,
              error: `Selected fixed question in "${part.title}" does not belong to its chosen collections.`,
            };
          }
          if (usedPoolIds.has(qId)) {
            return {
              success: false,
              error: `Duplicate question found in "${part.title}". Each question can only appear in one part.`,
            };
          }
          usedPoolIds.add(qId);
        }
      }

      // 2. Simulate difficulty_mix parts
      for (const part of normalizedParts) {
        if (part.strategyType !== "difficulty_mix") continue;
        const availByDiff: Record<"easy" | "medium" | "hard", string[]> = {
          easy: [],
          medium: [],
          hard: [],
        };
        const seenInPart = new Set<string>();
        for (const cid of part.collectionIds) {
          const colMap = questionsByCollection.get(cid);
          if (!colMap) continue;
          for (const [qId, diff] of colMap.entries()) {
            if (!usedPoolIds.has(qId) && !seenInPart.has(qId)) {
              seenInPart.add(qId);
              availByDiff[diff].push(qId);
            }
          }
        }

        const reqEasy = part.easy || 0;
        const reqMedium = part.medium || 0;
        const reqHard = part.hard || 0;

        if (availByDiff.easy.length < reqEasy) {
          return {
            success: false,
            error: `"${part.title}" requires ${reqEasy} Easy question(s), but only ${availByDiff.easy.length} unique Easy question(s) remain available across its collections.`,
          };
        }
        if (availByDiff.medium.length < reqMedium) {
          return {
            success: false,
            error: `"${part.title}" requires ${reqMedium} Medium question(s), but only ${availByDiff.medium.length} unique Medium question(s) remain available across its collections.`,
          };
        }
        if (availByDiff.hard.length < reqHard) {
          return {
            success: false,
            error: `"${part.title}" requires ${reqHard} Hard question(s), but only ${availByDiff.hard.length} unique Hard question(s) remain available across its collections.`,
          };
        }

        for (const qId of availByDiff.easy.slice(0, reqEasy)) usedPoolIds.add(qId);
        for (const qId of availByDiff.medium.slice(0, reqMedium)) usedPoolIds.add(qId);
        for (const qId of availByDiff.hard.slice(0, reqHard)) usedPoolIds.add(qId);
      }

      // 3. Simulate random_n parts
      for (const part of normalizedParts) {
        if (part.strategyType !== "random_n") continue;
        const availIds: string[] = [];
        const seenInPart = new Set<string>();
        for (const cid of part.collectionIds) {
          const colMap = questionsByCollection.get(cid);
          if (!colMap) continue;
          for (const qId of colMap.keys()) {
            if (!usedPoolIds.has(qId) && !seenInPart.has(qId)) {
              seenInPart.add(qId);
              availIds.push(qId);
            }
          }
        }

        const reqCount = part.count || 0;
        if (availIds.length < reqCount) {
          return {
            success: false,
            error: `"${part.title}" requires ${reqCount} question(s), but only ${availIds.length} unique question(s) remain available across its collections (after avoiding duplicates across parts).`,
          };
        }
        for (const qId of availIds.slice(0, reqCount)) usedPoolIds.add(qId);
      }

      effectiveStrategyType = "multi_part";
      effectiveStrategyConfig = {
        parts: normalizedParts,
        collectionIds: allCollectionIds,
      };
      effectiveGradingStrategy = "multi_part";
      effectiveGradingConfig = {
        totalMarks,
        parts: normalizedParts.map((p) => ({
          id: p.id,
          title: p.title,
          totalMarks: p.totalMarks,
        })),
      };
    } else {
      const rawCollectionIds =
        data.strategyConfig &&
        "collectionIds" in data.strategyConfig &&
        Array.isArray(data.strategyConfig.collectionIds)
          ? data.strategyConfig.collectionIds.filter(
              (id): id is string =>
                typeof id === "string" && Boolean(id.trim()),
            )
          : [];

      const uniqueCollectionIds = Array.from(new Set(rawCollectionIds));

      if (
        !isLockedCodingAssessment &&
        data.strategyType !== "lab_external" &&
        uniqueCollectionIds.length === 0
      ) {
        return {
          success: false,
          error:
            "At least one question collection must be selected for this assessment",
        };
      }
    }

    // Merge external-assessment individual students & preserve attendancePostedScopes
    if (data.assessmentType === "external_assessment" && effectiveStrategyConfig) {
      const existingScopes = getAttendancePostedScopesFromConfig(
        existing?.strategyConfig,
      );
      const rawIndividuals =
        data.individualAssignments !== undefined
          ? data.individualAssignments
          : getIndividualAssignmentsFromConfig(existing?.strategyConfig);

      const seenStudents = new Set<string>();
      const normalizedIndividuals: ExternalIndividualAssignment[] = [];
      for (const item of rawIndividuals) {
        const studentId = item.studentId?.trim();
        if (!studentId || seenStudents.has(studentId)) continue;
        seenStudents.add(studentId);
        normalizedIndividuals.push({
          studentId,
          facultyId: item.facultyId?.trim() || null,
        });
      }

      effectiveStrategyConfig = {
        ...(effectiveStrategyConfig as Record<string, unknown>),
        individualAssignments: normalizedIndividuals,
        ...(existingScopes.length > 0
          ? { attendancePostedScopes: existingScopes }
          : {}),
      } as StrategyConfig;
    }

    // Enforce pre-exam edit lock for ongoing or already-attempted coding/external assessments
    if (isLockedCodingAssessment && existing) {
      const stripExternalMeta = (cfg: unknown) => {
        if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return cfg;
        const {
          individualAssignments: _ind,
          attendancePostedScopes: _scopes,
          ...rest
        } = cfg as Record<string, unknown>;
        return rest;
      };
      const prevStrategyStr = JSON.stringify({
        strategyType: existing.strategyType,
        strategyConfig: stripExternalMeta(existing.strategyConfig),
        gradingStrategy: existing.gradingStrategy,
        gradingConfig: existing.gradingConfig,
      });
      const nextStrategyStr = JSON.stringify({
        strategyType: effectiveStrategyType,
        strategyConfig: stripExternalMeta(effectiveStrategyConfig),
        gradingStrategy: effectiveGradingStrategy,
        gradingConfig: effectiveGradingConfig,
      });

      if (prevStrategyStr !== nextStrategyStr) {
        return {
          success: false,
          error: lockReasonMessage,
        };
      }
    }

    const commonFields = {
      title: data.title.trim(),
      description: data.description?.trim() || null,
      assessmentType: data.assessmentType,
      labId: data.labId || null,
      durationMinutes: Number(data.durationMinutes) || 60,
      requiresPin: Boolean(data.requiresPin),
      requireShieldIt: data.requireShieldIt !== undefined ? Boolean(data.requireShieldIt) : true,
      strategyType: effectiveStrategyType,
      strategyConfig: effectiveStrategyConfig,
      gradingStrategy: effectiveGradingStrategy,
      gradingConfig: effectiveGradingConfig,
      startTime: defaultStartTime,
      endTime: defaultEndTime,
      isPrivate: true,
    };

    if (assessmentId) {
      await db
        .update(exams)
        .set({
          ...commonFields,
          updatedAt: new Date(),
        })
        .where(eq(exams.id, assessmentId));
    } else {
      const [newExam] = await db
        .insert(exams)
        .values({
          ...commonFields,
          ownerId: session.user.id,
        })
        .returning();
      assessmentId = newExam.id;
    }

    if (!assessmentId) {
      return { success: false, error: "Failed to save assessment" };
    }

    // Sync collection links unless this is a locked coding assessment whose strategy did not change
    if (!isLockedCodingAssessment) {
      await db
        .delete(examCollections)
        .where(eq(examCollections.examId, assessmentId));

      // Save deduplicated collection links if present
      if (
        effectiveStrategyConfig &&
        "collectionIds" in effectiveStrategyConfig &&
        Array.isArray(effectiveStrategyConfig.collectionIds)
      ) {
        const uniqueCollectionIds = Array.from(
          new Set(
            effectiveStrategyConfig.collectionIds.filter(
              (id): id is string => typeof id === "string" && Boolean(id.trim()),
            ),
          ),
        );
        if (uniqueCollectionIds.length > 0) {
          await db
            .insert(examCollections)
            .values(
              uniqueCollectionIds.map((colId) => ({
                examId: assessmentId!,
                collectionId: colId,
              })),
            )
            .onConflictDoNothing();
        }
      }
    }

    // Validate that the assigned folder matches the assessment category
    if (data.labId) {
      const targetFolder = await db.query.labs.findFirst({
        where: eq(labs.id, data.labId),
        columns: { id: true, branch: true },
      });
      if (targetFolder) {
        if (
          data.assessmentType === "coding_assessment" &&
          targetFolder.branch !== "CODING"
        ) {
          return {
            success: false,
            error: "Selected folder is not a valid coding assessment folder",
          };
        }
        if (
          data.assessmentType === "external_assessment" &&
          targetFolder.branch !== "EXTERNAL"
        ) {
          return {
            success: false,
            error: "Selected folder is not a valid external assessment folder",
          };
        }
        if (
          data.assessmentType === "lab_assessment" &&
          (targetFolder.branch === "CODING" ||
            targetFolder.branch === "EXTERNAL")
        ) {
          return {
            success: false,
            error: "Selected lab subject is invalid for a lab assessment",
          };
        }
      }
    }

    // Auto-inherit folder's group & faculty assignments on creation if not provided (lab assessments only)
    let groupAssignments = data.groupAssignments;
    if (
      !data.id &&
      (!groupAssignments || groupAssignments.length === 0) &&
      data.labId &&
      data.assessmentType === "lab_assessment"
    ) {
      const folderAssignments = await db.query.labGroupFaculty.findMany({
        where: eq(labGroupFaculty.labId, data.labId),
      });
      if (folderAssignments.length > 0) {
        const groupMap = new Map<string, string[]>();
        for (const a of folderAssignments) {
          const list = groupMap.get(a.groupId) || [];
          if (!list.includes(a.facultyId)) list.push(a.facultyId);
          groupMap.set(a.groupId, list);
        }
        groupAssignments = Array.from(groupMap.entries()).map(
          ([groupId, facultyIds]) => ({
            groupId,
            facultyIds,
          }),
        );
      }
    }

    // Re-sync exam groups & group faculty assignments atomically
    if (groupAssignments) {
      await db.transaction(async (tx) => {
        // 1. Get existing slots to preserve faculty-scheduled times
        const existingSlots = await tx.query.examGroups.findMany({
          where: eq(examGroups.examId, assessmentId!),
        });
        const slotMap = new Map(existingSlots.map((s) => [s.groupId, s]));

        await tx
          .delete(examGroupFaculty)
          .where(eq(examGroupFaculty.examId, assessmentId!));
        await tx.delete(examGroups).where(eq(examGroups.examId, assessmentId!));

        const groupRows = groupAssignments!.map((ga) => {
          const existing = slotMap.get(ga.groupId);
          const slotInput = data.groupSlots?.find(
            (s) => s.groupId === ga.groupId,
          );

          return {
            examId: assessmentId!,
            groupId: ga.groupId,
            startTime: slotInput?.startTime
              ? new Date(slotInput.startTime)
              : existing?.startTime || null,
            endTime: slotInput?.endTime
              ? new Date(slotInput.endTime)
              : existing?.endTime || null,
            pin:
              slotInput?.pin !== undefined
                ? slotInput.pin
                : existing?.pin || null,
          };
        });

        if (groupRows.length > 0) {
          await tx.insert(examGroups).values(groupRows);
        }

        // Insert faculty-to-group assignments
        const facultyAssignments: {
          examId: string;
          groupId: string;
          facultyId: string;
        }[] = [];

        for (const ga of groupAssignments!) {
          for (const facultyId of ga.facultyIds) {
            facultyAssignments.push({
              examId: assessmentId!,
              groupId: ga.groupId,
              facultyId,
            });
          }
        }

        if (facultyAssignments.length > 0) {
          await tx.insert(examGroupFaculty).values(facultyAssignments);
        }
      });
    }

    revalidatePath("/admin/assessments");
    revalidatePath("/faculty/assessments");
    revalidatePath("/assessments");

    return { success: true, id: assessmentId };
  } catch (err: any) {
    console.error("[upsertAssessment]", err);
    return {
      success: false,
      error: err.message || "Failed to save assessment",
    };
  }
}

export async function deleteAssessment(id: string) {
  try {
    await requireAdmin();

    await db.delete(exams).where(eq(exams.id, id));

    revalidatePath("/admin/assessments");
    revalidatePath("/faculty/assessments");
    revalidatePath("/assessments");

    return { success: true };
  } catch (err: any) {
    console.error("[deleteAssessment]", err);
    return {
      success: false,
      error: err.message || "Failed to delete assessment",
    };
  }
}

export async function getAvailableLabs() {
  await requireFacultyOrAdmin();
  const labList = await db.query.labs.findMany({
    where: sql`coalesce(${labs.branch}, '') NOT IN ('CODING', 'EXTERNAL')`,
    orderBy: (labs, { asc }) => [asc(labs.name)],
    with: {
      facultyAssignments: {
        with: {
          group: true,
          faculty: true,
        },
      },
      exercises: {
        with: {
          collection: {
            columns: {
              id: true,
              title: true,
              description: true,
            },
          },
        },
      },
    },
  });

  const labAssessments = await db.query.exams.findMany({
    where: eq(exams.assessmentType, "lab_assessment"),
    columns: {
      id: true,
      labId: true,
      startTime: true,
      endTime: true,
    },
  });

  return labList.map((lab) => {
    const assessmentsForLab = labAssessments.filter((a) => a.labId === lab.id);
    const activeCount = assessmentsForLab.filter(
      (a) => deriveAssessmentStatus(a.startTime, a.endTime) === "active",
    ).length;
    const upcomingCount = assessmentsForLab.filter(
      (a) => deriveAssessmentStatus(a.startTime, a.endTime) === "upcoming",
    ).length;

    return {
      ...lab,
      assessmentsCount: assessmentsForLab.length,
      activeAssessmentsCount: activeCount,
      upcomingAssessmentsCount: upcomingCount,
    };
  });
}

export async function getAvailableCollections() {
  await requireFacultyOrAdmin();
  return db.query.questionCollections.findMany({
    orderBy: (c, { asc }) => [asc(c.title)],
    columns: {
      id: true,
      title: true,
      description: true,
    },
  });
}

export async function getAvailableGroups() {
  await requireFacultyOrAdmin();
  return db.query.userGroups.findMany({
    orderBy: (g, { asc }) => [asc(g.name)],
    columns: {
      id: true,
      name: true,
      description: true,
    },
  });
}

export async function getAvailableFaculty() {
  await requireFacultyOrAdmin();
  return db.query.user.findMany({
    where: eq(user.role, "faculty"),
    orderBy: (u, { asc }) => [asc(u.name)],
    columns: {
      id: true,
      name: true,
      email: true,
      username: true,
    },
  });
}

export async function getAvailableStudents() {
  await requireAdmin();
  return db.query.user.findMany({
    where: eq(user.role, "student"),
    orderBy: (u, { asc }) => [asc(u.name)],
    columns: {
      id: true,
      name: true,
      email: true,
      username: true,
      branch: true,
      section: true,
      semester: true,
    },
  });
}

export async function getExternalAssessmentViewReport(assessmentId: string) {
  const session = await requireAdmin();
  return buildExternalAssessmentCdcReportData({
    examId: assessmentId,
    isAdmin: true,
    actorUserId: session.user.id,
    actorName: session.user.name,
  });
}

export async function getExternalAssessmentExcelReport(assessmentId: string) {
  const session = await requireAdmin();
  return buildExternalAssessmentExcelReport({
    examId: assessmentId,
    actorUserId: session.user.id,
  });
}

// ─── CATEGORY FOLDERS (CODING & EXTERNAL) ────────────────────────────────────

async function getCategoryFolders(
  branch: "CODING" | "EXTERNAL",
  assessmentType: "coding_assessment" | "external_assessment",
) {
  await requireFacultyOrAdmin();

  const folderList = await db.query.labs.findMany({
    where: eq(labs.branch, branch),
    orderBy: (labs, { asc }) => [asc(labs.name)],
  });

  const folderAssessments = await db.query.exams.findMany({
    where: eq(exams.assessmentType, assessmentType),
    columns: {
      id: true,
      labId: true,
      startTime: true,
      endTime: true,
    },
  });

  return folderList.map((folder) => {
    const assessmentsForFolder = folderAssessments.filter(
      (a) => a.labId === folder.id,
    );
    const activeCount = assessmentsForFolder.filter(
      (a) => deriveAssessmentStatus(a.startTime, a.endTime) === "active",
    ).length;
    const upcomingCount = assessmentsForFolder.filter(
      (a) => deriveAssessmentStatus(a.startTime, a.endTime) === "upcoming",
    ).length;

    return {
      ...folder,
      assessmentsCount: assessmentsForFolder.length,
      activeAssessmentsCount: activeCount,
      upcomingAssessmentsCount: upcomingCount,
    };
  });
}

async function createCategoryFolder(
  branch: "CODING" | "EXTERNAL",
  label: string,
  data: { name: string; description?: string },
) {
  try {
    await requireAdmin();

    const existing = await db.query.labs.findFirst({
      where: and(
        eq(labs.branch, branch),
        sql`lower(${labs.name}) = lower(${data.name.trim()})`,
      ),
    });
    if (existing) {
      return {
        success: false,
        error: `A ${label} folder named "${existing.name}" already exists.`,
      };
    }

    const [newFolder] = await db
      .insert(labs)
      .values({
        name: data.name.trim(),
        branch,
        semester: 1,
        description: data.description?.trim() || null,
      })
      .returning();

    revalidatePath("/admin/assessments");
    revalidatePath("/faculty/assessments");
    revalidatePath("/assessments");
    return { success: true, folder: newFolder };
  } catch (err: any) {
    console.error(`[create${branch}Folder]`, err);
    return {
      success: false,
      error: err.message || "Failed to create folder",
    };
  }
}

async function updateCategoryFolder(data: {
  id: string;
  name: string;
  description?: string;
}) {
  try {
    await requireAdmin();

    await db
      .update(labs)
      .set({
        name: data.name.trim(),
        description: data.description?.trim() || null,
      })
      .where(eq(labs.id, data.id));

    revalidatePath("/admin/assessments");
    revalidatePath("/faculty/assessments");
    revalidatePath("/assessments");
    return { success: true };
  } catch (err: any) {
    console.error("[updateCategoryFolder]", err);
    return {
      success: false,
      error: err.message || "Failed to update folder",
    };
  }
}

async function deleteCategoryFolder(
  folderId: string,
  assessmentType: "coding_assessment" | "external_assessment",
) {
  try {
    await requireAdmin();

    // Delete assessments inside folder
    await db
      .delete(exams)
      .where(
        and(
          eq(exams.labId, folderId),
          eq(exams.assessmentType, assessmentType),
        ),
      );

    // Delete folder (cascades labGroupFaculty)
    await db.delete(labs).where(eq(labs.id, folderId));

    revalidatePath("/admin/assessments");
    revalidatePath("/faculty/assessments");
    revalidatePath("/assessments");
    return { success: true };
  } catch (err: any) {
    console.error("[deleteCategoryFolder]", err);
    return {
      success: false,
      error: err.message || "Failed to delete folder",
    };
  }
}

export async function getCodingFolders() {
  return getCategoryFolders("CODING", "coding_assessment");
}

/** Explicit bootstrap endpoint to create default folder and link orphans (Admin only) */
export async function ensureDefaultCodingFolder() {
  await requireAdmin();

  const existing = await db.query.labs.findFirst({
    where: eq(labs.branch, "CODING"),
  });
  if (existing) return existing;

  const [created] = await db
    .insert(labs)
    .values({
      name: "Level 1",
      branch: "CODING",
      semester: 1,
      description: "Level 1 Coding Assessments",
    })
    .returning();

  await db
    .update(exams)
    .set({ labId: created.id })
    .where(
      and(eq(exams.assessmentType, "coding_assessment"), isNull(exams.labId)),
    );

  return created;
}

export async function createCodingFolder(data: {
  name: string;
  description?: string;
}) {
  return createCategoryFolder("CODING", "coding", data);
}

export async function updateCodingFolder(data: {
  id: string;
  name: string;
  description?: string;
}) {
  return updateCategoryFolder(data);
}

export async function deleteCodingFolder(folderId: string) {
  return deleteCategoryFolder(folderId, "coding_assessment");
}

export async function getExternalFolders() {
  return getCategoryFolders("EXTERNAL", "external_assessment");
}

export async function createExternalFolder(data: {
  name: string;
  description?: string;
}) {
  return createCategoryFolder("EXTERNAL", "external", data);
}

export async function updateExternalFolder(data: {
  id: string;
  name: string;
  description?: string;
}) {
  return updateCategoryFolder(data);
}

export async function deleteExternalFolder(folderId: string) {
  return deleteCategoryFolder(folderId, "external_assessment");
}
