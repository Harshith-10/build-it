import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  examAttendance,
  examGroupFaculty,
  examGroups,
  exams,
  labGroupFaculty,
  userGroupMembers,
} from "@/db/schema";
import {
  getAttendancePostedScopesFromConfig,
  getIndividualAssignmentsFromConfig,
} from "@/lib/coding-parts";

export type ExternalAttendanceAccessResult =
  | { allowed: true }
  | {
      allowed: false;
      reason:
        | "not_assigned"
        | "not_posted"
        | "not_marked_present"
        | "marked_absent";
    };

/**
 * Returns all group IDs a faculty member is authorized to manage for an assessment
 * (direct `examGroupFaculty` plus folder-level `labGroupFaculty`).
 */
export async function getFacultyAuthorizedGroupIds(
  userId: string,
  assessmentId: string,
): Promise<string[]> {
  const directAssigned = await db.query.examGroupFaculty.findMany({
    where: and(
      eq(examGroupFaculty.examId, assessmentId),
      eq(examGroupFaculty.facultyId, userId),
    ),
    columns: { groupId: true },
  });
  const allowedGroupIds = new Set<string>(
    directAssigned.map((a) => a.groupId),
  );

  const examItem = await db.query.exams.findFirst({
    where: eq(exams.id, assessmentId),
    columns: { labId: true },
  });

  if (examItem?.labId) {
    const labAssigned = await db.query.labGroupFaculty.findMany({
      where: and(
        eq(labGroupFaculty.labId, examItem.labId),
        eq(labGroupFaculty.facultyId, userId),
      ),
      columns: { groupId: true },
    });
    for (const la of labAssigned) {
      allowedGroupIds.add(la.groupId);
    }
  }

  return Array.from(allowedGroupIds);
}

/**
 * Returns individual student IDs assigned to a faculty (or all for admin)
 * inside an external assessment's `strategyConfig.individualAssignments`.
 */
export function getAuthorizedIndividualStudentIds(
  exam: { assessmentType: string; strategyConfig: unknown },
  userId: string,
  isAdmin: boolean,
): string[] {
  if (exam.assessmentType !== "external_assessment") {
    return [];
  }
  const assignments = getIndividualAssignmentsFromConfig(exam.strategyConfig);
  if (isAdmin) {
    return assignments.map((a) => a.studentId);
  }
  return assignments
    .filter((a) => a.facultyId === userId)
    .map((a) => a.studentId);
}

export function isStudentIndividuallyAssigned(
  exam: { assessmentType: string; strategyConfig: unknown },
  userId: string,
): boolean {
  if (exam.assessmentType !== "external_assessment") {
    return false;
  }
  return getIndividualAssignmentsFromConfig(exam.strategyConfig).some(
    (a) => a.studentId === userId,
  );
}

/**
 * Enforces the external-assessment rule that students cannot start or continue
 * until their respective faculty posts attendance and marks them Present.
 */
export async function checkExternalAssessmentAttendanceAccess(
  exam: {
    id: string;
    assessmentType: string;
    attendancePosted: boolean;
    strategyConfig: unknown;
  },
  userId: string,
): Promise<ExternalAttendanceAccessResult> {
  if (exam.assessmentType !== "external_assessment") {
    return { allowed: true };
  }

  const [memberships, assignedExamGroups] = await Promise.all([
    db.query.userGroupMembers.findMany({
      where: eq(userGroupMembers.userId, userId),
      columns: { groupId: true },
    }),
    db.query.examGroups.findMany({
      where: eq(examGroups.examId, exam.id),
      columns: { groupId: true },
    }),
  ]);

  const userGroupSet = new Set(memberships.map((m) => m.groupId));
  const studentScopes = assignedExamGroups
    .map((g) => g.groupId)
    .filter((gid) => userGroupSet.has(gid));

  if (isStudentIndividuallyAssigned(exam, userId)) {
    studentScopes.push("individual");
  }

  if (studentScopes.length === 0) {
    return { allowed: false, reason: "not_assigned" };
  }

  const postedScopes = getAttendancePostedScopesFromConfig(exam.strategyConfig);
  const isPostedForStudent =
    postedScopes.some((scope) => studentScopes.includes(scope)) ||
    (exam.attendancePosted && postedScopes.length === 0);

  if (!isPostedForStudent) {
    return { allowed: false, reason: "not_posted" };
  }

  const attendance = await db.query.examAttendance.findFirst({
    where: and(
      eq(examAttendance.examId, exam.id),
      eq(examAttendance.userId, userId),
    ),
    columns: { present: true },
  });

  if (!attendance) {
    return { allowed: false, reason: "not_marked_present" };
  }

  if (!attendance.present) {
    return { allowed: false, reason: "marked_absent" };
  }

  return { allowed: true };
}
