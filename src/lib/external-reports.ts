import { and, eq, inArray, sql } from "drizzle-orm";
import ExcelJS from "exceljs";
import type { ExamCdcReportData } from "@/actions/admin/exams";
import { db } from "@/db";
import {
  examAssignments,
  examGroupFaculty,
  exams,
  questions,
  user,
  userGroupMembers,
  userGroups,
} from "@/db/schema";
import { normalizeBranch } from "@/lib/branch-utils";
import {
  calculateMultiPartScoreBreakdown,
  computeExamTotalMarksFromParts,
  getMultiPartStrategyParts,
} from "@/lib/coding-parts";
import { finalizeExpiredExamAssignments } from "@/lib/exam-finalization";
import {
  getAuthorizedIndividualStudentIds,
  getFacultyAuthorizedGroupIds,
} from "@/lib/external-attendance";

const OFFICIAL_BRANCH_DISPLAY_NAME: Record<string, string> = {
  CSE: "Computer Science and Engineering",
  CSM: "CSE (AI & ML)",
  CSD: "CSE (Data Science)",
  IT: "Information Technology",
  ECE: "Electronics and Communication Engineering",
  EEE: "Electrical and Electronics Engineering",
  MECH: "Mechanical Engineering",
  CIVIL: "Civil Engineering",
  AERO: "Aeronautical Engineering",
};

const STANDARD_BRANCH_ORDER = [
  "CSE",
  "CSM",
  "CSD",
  "IT",
  "ECE",
  "EEE",
  "MECH",
  "CIVIL",
  "AERO",
];

function toRomanNumeral(value: number | string | null | undefined): string {
  const n =
    typeof value === "string"
      ? Number.parseInt(value.trim(), 10)
      : Number(value);
  const romans: Record<number, string> = {
    1: "I",
    2: "II",
    3: "III",
    4: "IV",
    5: "V",
    6: "VI",
    7: "VII",
    8: "VIII",
  };
  return Number.isFinite(n) && romans[n] ? romans[n] : "";
}

function extractWeekNumber(
  title: string,
  description?: string | null,
): string | null {
  const pattern = /\bweek\s*(?:no\.?\s*)?[:#-]?\s*(\d+)\b/i;
  const fromTitle = title.match(pattern);
  if (fromTitle?.[1]) return fromTitle[1];
  if (description) {
    const fromDesc = description.match(pattern);
    if (fromDesc?.[1]) return fromDesc[1];
  }
  return null;
}

function computeTotalPossibleForAssignment(
  selectedExam: {
    gradingStrategy: string;
    gradingConfig: unknown;
    strategyType: string;
    strategyConfig: unknown;
  },
  assignedQIds: string[],
  questionMap: Map<string, string>,
): number {
  const gradingStrategy = selectedExam.gradingStrategy;
  const gradingConfig = selectedExam.gradingConfig as
    | Record<string, any>
    | undefined;

  if (gradingStrategy === "multi_part") {
    const parts = getMultiPartStrategyParts(
      selectedExam.strategyType,
      selectedExam.strategyConfig,
    );
    if (parts && parts.length > 0) {
      return computeExamTotalMarksFromParts(parts);
    }
    return Number(gradingConfig?.totalMarks) || 100;
  }

  let totalPossible = 0;
  if (gradingStrategy === "linear") {
    const marksPerQ = Number(gradingConfig?.totalMarks) || 0;
    totalPossible = assignedQIds.length * marksPerQ;
  } else if (gradingStrategy === "difficulty_based") {
    for (const qId of assignedQIds) {
      const diff = questionMap.get(qId) || "medium";
      if (diff === "easy") totalPossible += Number(gradingConfig?.easyWeight) || 5;
      else if (diff === "hard") totalPossible += Number(gradingConfig?.hardWeight) || 20;
      else totalPossible += Number(gradingConfig?.mediumWeight) || 10;
    }
  } else if (gradingStrategy === "count_based") {
    const thresholds = (gradingConfig?.thresholds || []) as {
      count: number;
      marks: number;
    }[];
    if (thresholds.length > 0) {
      totalPossible = Math.max(...thresholds.map((t) => t.marks));
    }
  }

  return totalPossible > 0
    ? totalPossible
    : Number(gradingConfig?.totalMarks) || 100;
}

async function resolveScopedAssignments(params: {
  examId: string;
  isAdmin: boolean;
  actorUserId: string;
}) {
  const selectedExam = await db.query.exams.findFirst({
    where: and(
      eq(exams.id, params.examId),
      eq(exams.assessmentType, "external_assessment"),
    ),
    with: {
      lab: true,
      groups: {
        with: {
          group: { columns: { id: true, name: true } },
        },
      },
    },
  });

  if (!selectedExam) {
    return { error: "External assessment not found" as const };
  }

  await finalizeExpiredExamAssignments(params.examId);

  let studentIdsFilter: string[] | undefined;
  let scopeLabel = "Overall";

  if (!params.isAdmin) {
    const [allowedGroupIds, allowedIndividualIds] = await Promise.all([
      getFacultyAuthorizedGroupIds(params.actorUserId, params.examId),
      Promise.resolve(
        getAuthorizedIndividualStudentIds(
          selectedExam,
          params.actorUserId,
          false,
        ),
      ),
    ]);

    if (allowedGroupIds.length === 0 && allowedIndividualIds.length === 0) {
      return {
        error:
          "You are not assigned to any group or student for this external assessment." as const,
      };
    }

    const scopeParts: string[] = [];
    const studentIdSet = new Set<string>(allowedIndividualIds);

    if (allowedGroupIds.length > 0) {
      const [groups, members] = await Promise.all([
        db.query.userGroups.findMany({
          where: inArray(userGroups.id, allowedGroupIds),
          columns: { name: true },
        }),
        db.query.userGroupMembers.findMany({
          where: inArray(userGroupMembers.groupId, allowedGroupIds),
          columns: { userId: true },
        }),
      ]);
      for (const g of groups) {
        if (g.name) scopeParts.push(g.name);
      }
      for (const m of members) {
        studentIdSet.add(m.userId);
      }
    }

    if (allowedIndividualIds.length > 0) {
      scopeParts.push("Individual Students");
    }

    scopeLabel =
      scopeParts.length > 0 ? scopeParts.join(", ") : "Assigned Section";
    studentIdsFilter = Array.from(studentIdSet);
  }

  const assignmentsData = await db
    .select({
      assignment: examAssignments,
      user: user,
    })
    .from(examAssignments)
    .innerJoin(user, eq(examAssignments.userId, user.id))
    .where(
      and(
        eq(examAssignments.examId, params.examId),
        studentIdsFilter && studentIdsFilter.length > 0
          ? inArray(examAssignments.userId, studentIdsFilter)
          : studentIdsFilter
            ? sql`1 = 0`
            : undefined,
      ),
    );

  const allAssignedQuestionIds = Array.from(
    new Set(
      assignmentsData.flatMap(
        (a) => (a.assignment.assignedQuestionIds as string[]) || [],
      ),
    ),
  );

  const allAssignedQuestions =
    allAssignedQuestionIds.length > 0
      ? await db.query.questions.findMany({
          where: inArray(questions.id, allAssignedQuestionIds),
          columns: { id: true, difficulty: true },
        })
      : [];

  const questionMap = new Map<string, string>();
  for (const q of allAssignedQuestions) {
    questionMap.set(q.id, q.difficulty || "medium");
  }

  return {
    selectedExam,
    assignmentsData,
    questionMap,
    scopeLabel,
  };
}

export async function buildExternalAssessmentCdcReportData(params: {
  examId: string;
  isAdmin: boolean;
  actorUserId: string;
  actorName?: string | null;
}): Promise<{
  success: boolean;
  data?: ExamCdcReportData;
  error?: string;
}> {
  try {
    const resolved = await resolveScopedAssignments(params);
    if ("error" in resolved) {
      return { success: false, error: resolved.error };
    }

    const { selectedExam, assignmentsData, questionMap, scopeLabel } =
      resolved;

    const studentList = assignmentsData.map((record) => {
      const startedAt = record.assignment.startedAt;
      const completedAt = record.assignment.completedAt;
      let timeMin = 0;
      if (startedAt && completedAt) {
        const diffMs =
          new Date(completedAt).getTime() - new Date(startedAt).getTime();
        timeMin = Math.max(0, Math.round(diffMs / 60000));
      } else if (startedAt) {
        const diffMs = Date.now() - new Date(startedAt).getTime();
        const durationMin = selectedExam.durationMinutes || 180;
        timeMin = Math.max(
          0,
          Math.min(Math.round(diffMs / 60000), durationMin),
        );
      }

      const branch = record.user.branch
        ? normalizeBranch(record.user.branch)
        : "OTHER";
      const rollNumber = record.user.username
        ? record.user.username.toUpperCase()
        : record.user.displayUsername
          ? record.user.displayUsername.toUpperCase()
          : "N/A";

      const rawScore = record.assignment.score ?? 0;
      const assignedQIds =
        (record.assignment.assignedQuestionIds as string[]) || [];
      const totalPossible = computeTotalPossibleForAssignment(
        selectedExam,
        assignedQIds,
        questionMap,
      );

      const scaledScore =
        totalPossible > 0 ? (rawScore / totalPossible) * 100 : rawScore;

      let badge = "";
      if (scaledScore >= 99.99 || rawScore >= totalPossible) {
        badge = "Excellence";
      } else if (scaledScore >= 90) {
        badge = "Elite";
      } else if (scaledScore >= 80) {
        badge = "Gold";
      } else if (scaledScore >= 75) {
        badge = "Silver";
      }

      return {
        name: record.user.name || "Unknown",
        rollNumber,
        branch,
        marks: Math.round(scaledScore),
        badge,
        timeMin,
      };
    });

    studentList.sort((a, b) => {
      if (b.marks !== a.marks) return b.marks - a.marks;
      if (a.timeMin !== b.timeMin) return a.timeMin - b.timeMin;
      return a.name.localeCompare(b.name);
    });

    const students = studentList.map((s, idx) => ({
      sNo: idx + 1,
      ...s,
    }));

    const presentBranches = Array.from(new Set(students.map((s) => s.branch)));
    const orderedBranches = [
      ...STANDARD_BRANCH_ORDER.filter((b) => presentBranches.includes(b)),
      ...presentBranches.filter((b) => !STANDARD_BRANCH_ORDER.includes(b)),
    ];

    const branchSummary = orderedBranches.map((code) => {
      const branchStudents = students.filter((s) => s.branch === code);
      let excellence = 0;
      let elite = 0;
      let gold = 0;
      let silver = 0;
      let others = 0;

      for (const s of branchStudents) {
        if (s.badge === "Excellence") excellence++;
        else if (s.badge === "Elite") elite++;
        else if (s.badge === "Gold") gold++;
        else if (s.badge === "Silver") silver++;
        else others++;
      }

      return {
        branchCode: code,
        branchName: OFFICIAL_BRANCH_DISPLAY_NAME[code] || code,
        total: branchStudents.length,
        excellence,
        elite,
        gold,
        silver,
        others,
      };
    });

    const totals = {
      total: students.length,
      excellence: branchSummary.reduce((acc, b) => acc + b.excellence, 0),
      elite: branchSummary.reduce((acc, b) => acc + b.elite, 0),
      gold: branchSummary.reduce((acc, b) => acc + b.gold, 0),
      silver: branchSummary.reduce((acc, b) => acc + b.silver, 0),
      others: branchSummary.reduce((acc, b) => acc + b.others, 0),
    };

    let facultyName = !params.isAdmin ? params.actorName || "" : "";
    if (!facultyName) {
      const assignedFacultyList = await db.query.examGroupFaculty.findMany({
        where: eq(examGroupFaculty.examId, params.examId),
        with: {
          faculty: {
            columns: { name: true },
          },
        },
      });
      const names = Array.from(
        new Set(assignedFacultyList.map((f) => f.faculty.name).filter(Boolean)),
      );
      if (names.length > 0) {
        facultyName = names.join(", ");
      }
    }
    if (!facultyName && selectedExam.ownerId) {
      const owner = await db.query.user.findFirst({
        where: eq(user.id, selectedExam.ownerId),
        columns: { name: true },
      });
      facultyName = owner?.name || "";
    }
    if (!facultyName) {
      facultyName = params.actorName || "Faculty Incharge";
    }

    const topic = selectedExam.description?.trim() || selectedExam.title;

    let branchAndSection = scopeLabel;
    if (params.isAdmin) {
      const nonGlobalGroups = selectedExam.groups
        .map((g) => g.group.name)
        .filter((name) => {
          const lower = name.trim().toLowerCase();
          return (
            lower !== "all" && lower !== "all users" && lower !== "all user"
          );
        });
      const individualCount = getAuthorizedIndividualStudentIds(
        selectedExam,
        params.actorUserId,
        true,
      ).length;

      if (nonGlobalGroups.length > 0) {
        branchAndSection =
          individualCount > 0
            ? `${nonGlobalGroups.join(", ")}, Individual Students`
            : nonGlobalGroups.join(", ");
      } else if (individualCount > 0) {
        branchAndSection = "Individual Students";
      } else if (assignmentsData.length > 0) {
        const distinctBranches = Array.from(
          new Set(
            assignmentsData.map((r) => r.user.branch?.trim()).filter(Boolean),
          ),
        );
        const distinctSections = Array.from(
          new Set(
            assignmentsData.map((r) => r.user.section?.trim()).filter(Boolean),
          ),
        );
        if (distinctBranches.length === 1 && distinctSections.length === 1) {
          branchAndSection = `${distinctBranches[0]} - ${distinctSections[0]}`;
        } else if (distinctBranches.length === 1 && distinctBranches[0]) {
          branchAndSection = distinctBranches[0];
        }
      }
    }

    const studentSemesters = Array.from(
      new Set(
        assignmentsData.map((r) => r.user.semester?.trim()).filter(Boolean),
      ),
    );
    const fallbackSem =
      studentSemesters.length === 1 ? studentSemesters[0] : null;
    const romanSem = toRomanNumeral(selectedExam.lab?.semester ?? fallbackSem);

    const upperTitle = selectedExam.title.toUpperCase();
    const semPrefix =
      romanSem && !/b\.?\s*tech|semester/i.test(upperTitle)
        ? `B.TECH ${romanSem} SEMESTER - `
        : "";
    const courseHeader = selectedExam.lab
      ? `${semPrefix}${selectedExam.lab.name.toUpperCase()}`
      : `${semPrefix}${upperTitle}`;
    const resultHeader = selectedExam.lab ? upperTitle : "";
    const weekNo = extractWeekNumber(
      selectedExam.title,
      selectedExam.description,
    );

    return {
      success: true,
      data: {
        exam: {
          id: selectedExam.id,
          title: selectedExam.title,
          startTime: selectedExam.startTime,
          endTime: selectedExam.endTime,
          totalPossibleScore: 100,
        },
        role: params.isAdmin ? "admin" : "faculty",
        scopeLabel,
        facultyName,
        branchAndSection,
        courseHeader,
        resultHeader,
        weekNo,
        topic,
        batch: branchAndSection,
        totalAppeared: students.length,
        branchSummary,
        totals,
        students,
      },
    };
  } catch (error) {
    console.error("[buildExternalAssessmentCdcReportData]", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to load report",
    };
  }
}

export async function buildExternalAssessmentExcelReport(params: {
  examId: string;
  actorUserId: string;
}): Promise<{
  success: boolean;
  base64?: string;
  filename?: string;
  error?: string;
}> {
  try {
    const resolved = await resolveScopedAssignments({
      examId: params.examId,
      isAdmin: true,
      actorUserId: params.actorUserId,
    });
    if ("error" in resolved) {
      return { success: false, error: resolved.error };
    }

    const { selectedExam, assignmentsData, questionMap } = resolved;

    if (assignmentsData.length === 0) {
      return {
        success: false,
        error: "No student attempts found for this external assessment.",
      };
    }

    // Fetch submissions if multi-part so part columns can be included
    const multiParts = getMultiPartStrategyParts(
      selectedExam.strategyType,
      selectedExam.strategyConfig,
    );
    const submissionsByAssignment = new Map<
      string,
      Array<{
        questionId: string;
        testCasesPassed: number | null;
        totalTestCases: number | null;
        verdict: string | null;
      }>
    >();

    if (multiParts && multiParts.length > 0) {
      const assignmentIds = assignmentsData.map((r) => r.assignment.id);
      const { submissions } = await import("@/db/schema/assignments");
      const rows = await db
        .select({
          assignmentId: submissions.assignmentId,
          questionId: submissions.questionId,
          testCasesPassed: submissions.testCasesPassed,
          totalTestCases: submissions.totalTestCases,
          verdict: submissions.verdict,
        })
        .from(submissions)
        .where(inArray(submissions.assignmentId, assignmentIds));

      for (const r of rows) {
        const list = submissionsByAssignment.get(r.assignmentId) || [];
        list.push(r);
        submissionsByAssignment.set(r.assignmentId, list);
      }
    }

    const studentData = assignmentsData.map((record) => {
      const startedAt = record.assignment.startedAt;
      const completedAt = record.assignment.completedAt;
      let timeMin = 0;
      if (startedAt && completedAt) {
        const diffMs =
          new Date(completedAt).getTime() - new Date(startedAt).getTime();
        timeMin = Math.max(0, Math.round(diffMs / 60000));
      } else if (startedAt) {
        const diffMs = Date.now() - new Date(startedAt).getTime();
        timeMin = Math.max(0, Math.round(diffMs / 60000));
      }

      const normalized = record.user.branch
        ? normalizeBranch(record.user.branch)
        : "OTHER";
      const rollNumber = record.user.username
        ? record.user.username.toUpperCase()
        : record.user.displayUsername
          ? record.user.displayUsername.toUpperCase()
          : "N/A";

      const rawScore = record.assignment.score ?? 0;
      const assignedQIds =
        (record.assignment.assignedQuestionIds as string[]) || [];
      const totalPossible = computeTotalPossibleForAssignment(
        selectedExam,
        assignedQIds,
        questionMap,
      );
      const percentScore =
        totalPossible > 0 ? (rawScore / totalPossible) * 100 : rawScore;

      let badge = "-";
      if (percentScore >= 99.99 || rawScore >= totalPossible) {
        badge = "Excellence";
      } else if (percentScore >= 90) {
        badge = "Elite";
      } else if (percentScore >= 80) {
        badge = "Gold";
      } else if (percentScore >= 75) {
        badge = "Silver";
      }

      const partScores =
        Array.isArray(record.assignment.assignedParts) &&
        record.assignment.assignedParts.length > 0
          ? calculateMultiPartScoreBreakdown(
              record.assignment.assignedParts,
              submissionsByAssignment.get(record.assignment.id) || [],
            )
          : [];

      return {
        name: record.user.name || "Unknown",
        rollNumber,
        branch: normalized,
        score: rawScore,
        badge,
        timeMin,
        partScores,
      };
    });

    studentData.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.timeMin !== b.timeMin) return a.timeMin - b.timeMin;
      return a.name.localeCompare(b.name);
    });

    const partHeaders =
      multiParts && multiParts.length > 0
        ? multiParts.map((p) => ({
            header: `${p.title} (${p.totalMarks})`,
            key: `part_${p.id}`,
            width: 18,
          }))
        : [];

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "BuildIT Admin";
    workbook.created = new Date();

    const cellBorder: Partial<ExcelJS.Borders> = {
      top: { style: "thin", color: { argb: "FFE2E8F0" } },
      bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
      left: { style: "thin", color: { argb: "FFE2E8F0" } },
      right: { style: "thin", color: { argb: "FFE2E8F0" } },
    };

    const applyBadgeStyle = (cell: ExcelJS.Cell, badge: string) => {
      cell.alignment = { vertical: "middle", horizontal: "center" };
      if (badge === "Excellence") {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFEDE9FE" },
        };
        cell.font = { color: { argb: "FF6D28D9" }, bold: true };
      } else if (badge === "Elite") {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFE0E7FF" },
        };
        cell.font = { color: { argb: "FF3730A3" }, bold: true };
      } else if (badge === "Gold") {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFFEF3C7" },
        };
        cell.font = { color: { argb: "FF92400E" }, bold: true };
      } else if (badge === "Silver") {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFF1F5F9" },
        };
        cell.font = { color: { argb: "FF475569" }, bold: true };
      } else {
        cell.font = { color: { argb: "FF94A3B8" } };
      }
    };

    const overallSheet = workbook.addWorksheet("Overall Rankings");
    overallSheet.columns = [
      { header: "Rank", key: "rank", width: 10 },
      { header: "Name", key: "name", width: 28 },
      { header: "Roll Number", key: "rollNumber", width: 20 },
      { header: "Branch", key: "branch", width: 15 },
      ...partHeaders,
      { header: "Score", key: "score", width: 14 },
      { header: "Badge", key: "badge", width: 16 },
      { header: "Time (min)", key: "timeMin", width: 16 },
    ];

    const oHeader = overallSheet.getRow(1);
    oHeader.height = 28;
    oHeader.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF1E293B" },
    };
    oHeader.font = {
      name: "Calibri",
      size: 11,
      bold: true,
      color: { argb: "FFFFFFFF" },
    };
    oHeader.alignment = { vertical: "middle", horizontal: "center" };

    let prevOverallRank = 1;
    studentData.forEach((s, idx) => {
      let rank = idx + 1;
      if (idx > 0) {
        const prev = studentData[idx - 1];
        if (s.score === prev.score && s.timeMin === prev.timeMin) {
          rank = prevOverallRank;
        } else {
          prevOverallRank = rank;
        }
      }

      const partFields: Record<string, number | string> = {};
      if (multiParts) {
        for (const p of multiParts) {
          const match = s.partScores.find((ps) => ps.partId === p.id);
          partFields[`part_${p.id}`] = match ? match.score : "-";
        }
      }

      const r = overallSheet.addRow({
        rank,
        name: s.name,
        rollNumber: s.rollNumber,
        branch: s.branch,
        ...partFields,
        score: s.score,
        badge: s.badge,
        timeMin: s.timeMin,
      });
      r.height = 22;
      r.getCell("rank").alignment = { vertical: "middle", horizontal: "center" };
      r.getCell("name").alignment = { vertical: "middle", horizontal: "left" };
      r.getCell("rollNumber").alignment = { vertical: "middle", horizontal: "center" };
      r.getCell("branch").alignment = { vertical: "middle", horizontal: "center" };
      for (const ph of partHeaders) {
        r.getCell(ph.key).alignment = { vertical: "middle", horizontal: "center" };
      }
      r.getCell("score").alignment = { vertical: "middle", horizontal: "center" };
      r.getCell("timeMin").alignment = { vertical: "middle", horizontal: "center" };
      applyBadgeStyle(r.getCell("badge"), s.badge);
      r.eachCell((cell) => {
        cell.border = cellBorder;
      });
    });
    overallSheet.views = [{ state: "frozen", ySplit: 1 }];

    const branchMap = new Map<string, typeof studentData>();
    for (const s of studentData) {
      const b = s.branch || "OTHER";
      const list = branchMap.get(b) || [];
      list.push(s);
      branchMap.set(b, list);
    }

    for (const branch of Array.from(branchMap.keys()).sort()) {
      const branchStudents = branchMap.get(branch)!;
      const sheetName = `${branch} Rankings`
        .replace(/[\\/?*[\]:]/g, "_")
        .slice(0, 31);
      const branchSheet = workbook.addWorksheet(sheetName);
      branchSheet.columns = [
        { header: "Rank", key: "rank", width: 10 },
        { header: "Name", key: "name", width: 28 },
        { header: "Roll Number", key: "rollNumber", width: 20 },
        ...partHeaders,
        { header: "Score", key: "score", width: 14 },
        { header: "Badge", key: "badge", width: 16 },
        { header: "Time (min)", key: "timeMin", width: 16 },
      ];

      const bHeader = branchSheet.getRow(1);
      bHeader.height = 28;
      bHeader.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF2563EB" },
      };
      bHeader.font = {
        name: "Calibri",
        size: 11,
        bold: true,
        color: { argb: "FFFFFFFF" },
      };
      bHeader.alignment = { vertical: "middle", horizontal: "center" };

      let prevBranchRank = 1;
      branchStudents.forEach((s, idx) => {
        let rank = idx + 1;
        if (idx > 0) {
          const prev = branchStudents[idx - 1];
          if (s.score === prev.score && s.timeMin === prev.timeMin) {
            rank = prevBranchRank;
          } else {
            prevBranchRank = rank;
          }
        } else {
          prevBranchRank = 1;
        }

        const partFields: Record<string, number | string> = {};
        if (multiParts) {
          for (const p of multiParts) {
            const match = s.partScores.find((ps) => ps.partId === p.id);
            partFields[`part_${p.id}`] = match ? match.score : "-";
          }
        }

        const r = branchSheet.addRow({
          rank,
          name: s.name,
          rollNumber: s.rollNumber,
          ...partFields,
          score: s.score,
          badge: s.badge,
          timeMin: s.timeMin,
        });
        r.height = 22;
        r.getCell("rank").alignment = { vertical: "middle", horizontal: "center" };
        r.getCell("name").alignment = { vertical: "middle", horizontal: "left" };
        r.getCell("rollNumber").alignment = { vertical: "middle", horizontal: "center" };
        for (const ph of partHeaders) {
          r.getCell(ph.key).alignment = { vertical: "middle", horizontal: "center" };
        }
        r.getCell("score").alignment = { vertical: "middle", horizontal: "center" };
        r.getCell("timeMin").alignment = { vertical: "middle", horizontal: "center" };
        applyBadgeStyle(r.getCell("badge"), s.badge);
        r.eachCell((cell) => {
          cell.border = cellBorder;
        });
      });
      branchSheet.views = [{ state: "frozen", ySplit: 1 }];
    }

    const buffer = await workbook.xlsx.writeBuffer();
    const base64 = Buffer.from(buffer).toString("base64");
    const safeTitle = selectedExam.title.replace(/[^a-z0-9]/gi, "_");
    const filename = `${safeTitle}_Report.xlsx`;

    return { success: true, base64, filename };
  } catch (error) {
    console.error("[buildExternalAssessmentExcelReport]", error);
    return {
      success: false,
      error:
        error instanceof Error ? error.message : "Failed to generate report",
    };
  }
}
