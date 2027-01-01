import { and, eq, inArray } from "drizzle-orm";
import ExcelJS from "exceljs";
import { db } from "@/db";
import {
  examAssignments,
  examGroupFaculty,
  exams,
  submissions,
  user,
  userGroupMembers,
  userGroups,
} from "@/db/schema";
import { normalizeBranch } from "@/lib/branch-utils";
import {
  calculateMultiPartQuestionScores,
  computePartQuestionCount,
  getMultiPartStrategyParts,
  isExternalBestOfOnePart,
  roundMarks,
} from "@/lib/coding-parts";
import { finalizeExpiredExamAssignments } from "@/lib/exam-finalization";
import type { ExternalAssessmentPdfReportData } from "@/lib/export-exam-cdc-pdf";
import {
  getAuthorizedIndividualStudentIds,
  getFacultyAuthorizedGroupIds,
} from "@/lib/external-attendance";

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

function ceilMarks(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  // Normalize floating-point noise (e.g. 10.000000000000002 -> 10) before ceiling.
  return Math.ceil(roundMarks(value));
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

interface ReportPartMeta {
  id: string;
  title: string;
  questionCount: number;
}

interface ReportStudentRow {
  sNo: number;
  rollNumber: string;
  name: string;
  branch: string;
  attempted: boolean;
  questionScores: number[];
  totalScore: number;
}

async function resolveExternalReportRows(params: {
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

  let scopeLabel = "Overall";
  const targetStudentIds = new Set<string>();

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
    for (const id of allowedIndividualIds) {
      targetStudentIds.add(id);
    }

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
        targetStudentIds.add(m.userId);
      }
    }

    if (allowedIndividualIds.length > 0) {
      scopeParts.push("Individual Students");
    }

    scopeLabel =
      scopeParts.length > 0 ? scopeParts.join(", ") : "Assigned Section";
  } else {
    const assignedGroupIds = selectedExam.groups.map((g) => g.groupId);
    const individualIds = getAuthorizedIndividualStudentIds(
      selectedExam,
      params.actorUserId,
      true,
    );
    for (const id of individualIds) {
      targetStudentIds.add(id);
    }

    if (assignedGroupIds.length > 0) {
      const members = await db.query.userGroupMembers.findMany({
        where: inArray(userGroupMembers.groupId, assignedGroupIds),
        columns: { userId: true },
      });
      for (const m of members) {
        targetStudentIds.add(m.userId);
      }
    }
  }

  // Fetch assignments for the exam
  const allAssignments = await db.query.examAssignments.findMany({
    where: eq(examAssignments.examId, params.examId),
  });

  if (params.isAdmin) {
    for (const a of allAssignments) {
      targetStudentIds.add(a.userId);
    }
  }

  const scopedStudentIds = Array.from(targetStudentIds);
  if (scopedStudentIds.length === 0) {
    return {
      selectedExam,
      parts: [] as ReportPartMeta[],
      students: [] as ReportStudentRow[],
      scopeLabel,
      studentRowsForMeta: [] as Array<{
        branch: string | null;
        section: string | null;
        semester: string | null;
      }>,
    };
  }

  const studentUsers = await db.query.user.findMany({
    where: inArray(user.id, scopedStudentIds),
    columns: {
      id: true,
      name: true,
      username: true,
      displayUsername: true,
      branch: true,
      section: true,
      semester: true,
      role: true,
    },
  });

  const filteredUsers = studentUsers.filter(
    (u) => u.role !== "admin" && u.role !== "faculty",
  );

  const assignmentByUserId = new Map(
    allAssignments.map((a) => [a.userId, a]),
  );

  const scopedAssignmentIds: string[] = [];
  for (const u of filteredUsers) {
    const a = assignmentByUserId.get(u.id);
    if (a && !a.isTerminated) {
      scopedAssignmentIds.push(a.id);
    }
  }

  const submissionsByAssignment = new Map<
    string,
    Array<{
      questionId: string;
      testCasesPassed: number | null;
      totalTestCases: number | null;
      verdict: string | null;
    }>
  >();

  if (scopedAssignmentIds.length > 0) {
    const subRows = await db
      .select({
        assignmentId: submissions.assignmentId,
        questionId: submissions.questionId,
        testCasesPassed: submissions.testCasesPassed,
        totalTestCases: submissions.totalTestCases,
        verdict: submissions.verdict,
      })
      .from(submissions)
      .where(inArray(submissions.assignmentId, scopedAssignmentIds));

    for (const r of subRows) {
      const list = submissionsByAssignment.get(r.assignmentId) || [];
      list.push(r);
      submissionsByAssignment.set(r.assignmentId, list);
    }
  }

  const multiParts = getMultiPartStrategyParts(
    selectedExam.strategyType,
    selectedExam.strategyConfig,
  );
  const parts: ReportPartMeta[] =
    multiParts && multiParts.length > 0
      ? multiParts.map((p, idx) => ({
          id: p.id,
          title: p.title,
          questionCount: isExternalBestOfOnePart(p, idx, true)
            ? 1
            : Math.max(1, computePartQuestionCount(p)),
        }))
      : [];

  const totalScoreCols =
    parts.length > 0
      ? parts.reduce((sum, p) => sum + p.questionCount, 0)
      : 1;

  const unorderedRows = filteredUsers.map((studentUser) => {
    const rollNumber = studentUser.username
      ? studentUser.username.toUpperCase()
      : studentUser.displayUsername
        ? studentUser.displayUsername.toUpperCase()
        : "N/A";
    const branch = studentUser.branch
      ? normalizeBranch(studentUser.branch)
      : "OTHER";
    const assignment = assignmentByUserId.get(studentUser.id);
    const attempted = Boolean(assignment);

    let questionScores: number[] = [];
    let totalScore = 0;

    if (assignment) {
      if (assignment.isTerminated) {
        totalScore = 0;
        if (parts.length > 0) {
          questionScores = new Array(totalScoreCols).fill(0);
        }
      } else {
        totalScore = ceilMarks(assignment.score ?? 0);
        if (parts.length > 0) {
          if (
            Array.isArray(assignment.assignedParts) &&
            assignment.assignedParts.length > 0
          ) {
            const partScores = calculateMultiPartQuestionScores(
              assignment.assignedParts,
              submissionsByAssignment.get(assignment.id) || [],
              { isExternalAssessment: true },
            );
            for (let idx = 0; idx < parts.length; idx++) {
              const meta = parts[idx];
              const matched =
                partScores.find((ps) => ps.partId === meta.id) ??
                partScores[idx];
              const rawScores = matched?.questionScores ?? [];
              for (let qIdx = 0; qIdx < meta.questionCount; qIdx++) {
                questionScores.push(ceilMarks(rawScores[qIdx] ?? 0));
              }
            }
            totalScore = questionScores.reduce((sum, s) => sum + s, 0);
          } else {
            questionScores = new Array(totalScoreCols).fill(0);
            questionScores[0] = totalScore;
          }
        }
      }
    }

    return {
      rollNumber,
      name: studentUser.name || "Unknown",
      branch,
      attempted,
      questionScores,
      totalScore,
    };
  });

  // Sort strictly by roll number ascending (0-9 before A-Z, e.g. 24951A0501..24951A0599..24951A05A0..24951A05M4)
  unorderedRows.sort((a, b) => {
    const rollA = a.rollNumber.trim().toUpperCase();
    const rollB = b.rollNumber.trim().toUpperCase();
    if (rollA === "N/A" && rollB !== "N/A") return 1;
    if (rollB === "N/A" && rollA !== "N/A") return -1;
    if (rollA < rollB) return -1;
    if (rollA > rollB) return 1;
    return a.name.localeCompare(b.name);
  });

  const students: ReportStudentRow[] = unorderedRows.map((row, idx) => ({
    sNo: idx + 1,
    ...row,
  }));

  return {
    selectedExam,
    parts,
    students,
    scopeLabel,
    studentRowsForMeta: filteredUsers.map((u) => ({
      branch: u.branch,
      section: u.section,
      semester: u.semester,
    })),
  };
}

export async function buildExternalAssessmentCdcReportData(params: {
  examId: string;
  isAdmin: boolean;
  actorUserId: string;
  actorName?: string | null;
}): Promise<{
  success: boolean;
  data?: ExternalAssessmentPdfReportData;
  error?: string;
}> {
  try {
    const resolved = await resolveExternalReportRows(params);
    if ("error" in resolved) {
      return { success: false, error: resolved.error };
    }

    const { selectedExam, parts, students, scopeLabel, studentRowsForMeta } =
      resolved;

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
      } else if (studentRowsForMeta.length > 0) {
        const distinctBranches = Array.from(
          new Set(studentRowsForMeta.map((r) => r.branch?.trim()).filter(Boolean)),
        );
        const distinctSections = Array.from(
          new Set(studentRowsForMeta.map((r) => r.section?.trim()).filter(Boolean)),
        );
        if (distinctBranches.length === 1 && distinctSections.length === 1) {
          branchAndSection = `${distinctBranches[0]} - ${distinctSections[0]}`;
        } else if (distinctBranches.length === 1 && distinctBranches[0]) {
          branchAndSection = distinctBranches[0];
        }
      }
    }

    const studentSemesters = Array.from(
      new Set(studentRowsForMeta.map((r) => r.semester?.trim()).filter(Boolean)),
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
        },
        facultyName,
        branchAndSection,
        courseHeader,
        resultHeader,
        weekNo,
        parts,
        students: students.map((s) => ({
          sNo: s.sNo,
          rollNumber: s.rollNumber,
          name: s.name,
          attempted: s.attempted,
          questionScores: s.questionScores,
          totalScore: s.totalScore,
        })),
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

function populateExternalExcelSheet(
  sheet: ExcelJS.Worksheet,
  parts: ReportPartMeta[],
  rows: ReportStudentRow[],
  headerFillColor: string,
) {
  const hasParts = parts.length > 0;
  const totalScoreCols = hasParts
    ? parts.reduce((sum, p) => sum + p.questionCount, 0)
    : 1;

  // Build column definitions
  const cols: Array<{ header: string; width: number }> = [
    { header: "S No.", width: 10 },
    { header: "Roll No.", width: 20 },
    { header: "Name of the Student", width: 32 },
  ];

  if (hasParts) {
    for (const part of parts) {
      for (let q = 0; q < part.questionCount; q++) {
        cols.push({
          header: q === 0 ? part.title.toUpperCase() : "",
          width: 14,
        });
      }
    }
  } else {
    cols.push({ header: "Score", width: 14 });
  }

  sheet.columns = cols.map((c, idx) => ({
    header: c.header,
    key: `col_${idx}`,
    width: c.width,
  }));

  const cellBorder: Partial<ExcelJS.Borders> = {
    top: { style: "thin", color: { argb: "FFCBD5E1" } },
    bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
    left: { style: "thin", color: { argb: "FFCBD5E1" } },
    right: { style: "thin", color: { argb: "FFCBD5E1" } },
  };

  const headerRow = sheet.getRow(1);
  headerRow.height = 28;
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: headerFillColor },
  };
  headerRow.font = {
    name: "Calibri",
    size: 11,
    bold: true,
    color: { argb: "FFFFFFFF" },
  };
  headerRow.alignment = { vertical: "middle", horizontal: "center" };
  headerRow.eachCell((cell) => {
    cell.border = cellBorder;
  });

  // Merge grouped part headers across their sub-columns
  if (hasParts) {
    let colCursor = 4;
    for (const part of parts) {
      if (part.questionCount > 1) {
        sheet.mergeCells(1, colCursor, 1, colCursor + part.questionCount - 1);
      }
      colCursor += part.questionCount;
    }
  }

  rows.forEach((s, idx) => {
    const values: Array<string | number> = [
      idx + 1,
      s.rollNumber.toUpperCase(),
      s.name.toUpperCase(),
    ];

    if (!s.attempted) {
      values.push("Absent");
      for (let i = 1; i < totalScoreCols; i++) {
        values.push("");
      }
    } else if (hasParts) {
      for (const score of s.questionScores) {
        values.push(score);
      }
    } else {
      values.push(s.totalScore);
    }

    const r = sheet.addRow(values);
    r.height = 22;
    r.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
    r.getCell(2).alignment = { vertical: "middle", horizontal: "center" };
    r.getCell(3).alignment = { vertical: "middle", horizontal: "left" };

    if (!s.attempted) {
      if (totalScoreCols > 1) {
        sheet.mergeCells(r.number, 4, r.number, 3 + totalScoreCols);
      }
      const absentCell = r.getCell(4);
      absentCell.alignment = { vertical: "middle", horizontal: "center" };
      absentCell.font = {
        bold: true,
        color: { argb: "FFB91C1C" },
      };
    } else {
      for (let i = 0; i < totalScoreCols; i++) {
        r.getCell(4 + i).alignment = {
          vertical: "middle",
          horizontal: "center",
        };
      }
    }

    r.eachCell({ includeEmpty: true }, (cell) => {
      cell.border = cellBorder;
    });
  });

  sheet.views = [{ state: "frozen", ySplit: 1 }];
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
    const resolved = await resolveExternalReportRows({
      examId: params.examId,
      isAdmin: true,
      actorUserId: params.actorUserId,
    });
    if ("error" in resolved) {
      return { success: false, error: resolved.error };
    }

    const { selectedExam, parts, students } = resolved;

    if (students.length === 0) {
      return {
        success: false,
        error: "No students assigned to this external assessment.",
      };
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "BuildIT Admin";
    workbook.created = new Date();

    const overallSheet = workbook.addWorksheet("Overall Report");
    populateExternalExcelSheet(overallSheet, parts, students, "FF1E293B");

    const branchMap = new Map<string, ReportStudentRow[]>();
    for (const s of students) {
      const b = s.branch || "OTHER";
      const list = branchMap.get(b) || [];
      list.push(s);
      branchMap.set(b, list);
    }

    for (const branch of Array.from(branchMap.keys()).sort()) {
      const branchStudents = branchMap.get(branch)!;
      const sheetName = `${branch} Report`
        .replace(/[\\/?*[\]:]/g, "_")
        .slice(0, 31);
      const branchSheet = workbook.addWorksheet(sheetName);
      populateExternalExcelSheet(
        branchSheet,
        parts,
        branchStudents,
        "FF2563EB",
      );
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
