"use server";

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import {
  examAssignments,
  submissions,
  malpracticeEvents,
} from "@/db/schema/assignments";
import { user } from "@/db/schema/auth";
import {
  examAttendance,
  examGroupFaculty,
  examGroups,
  exams,
} from "@/db/schema/exams";
import { labGroupFaculty } from "@/db/schema/labs";
import { userGroups, userGroupMembers } from "@/db/schema/groups";
import { requireFacultyOrAdmin } from "@/lib/auth-access";
import { ASSESSMENT_CATEGORIES } from "@/lib/assessments";
import {
  calculateMultiPartScoreBreakdown,
  getAttendancePostedScopesFromConfig,
} from "@/lib/coding-parts";
import {
  getAuthorizedIndividualStudentIds,
  getFacultyAuthorizedGroupIds,
} from "@/lib/external-attendance";
import { buildExternalAssessmentCdcReportData } from "@/lib/external-reports";
import { finalizeExpiredExamAssignments } from "@/lib/exam-finalization";
import { getActiveSessionUserIds } from "@/lib/session-utils";

export async function getFacultyAssessments() {
  const session = await requireFacultyOrAdmin();
  const userId = session.user.id;
  const isAdmin = session.user.role === "admin";

  // Find which assessments and groups this faculty member is assigned to
  let assignedAssessmentIds: string[] = [];
  let assignedGroupFacultyMap: { examId: string; groupId: string }[] = [];
  let labFacultyMap: {
    labId: string;
    groupId: string;
    group: { id: string; name: string };
  }[] = [];

  if (isAdmin) {
    const allAssigned = await db.query.examGroupFaculty.findMany();
    assignedGroupFacultyMap = allAssigned;
    assignedAssessmentIds = Array.from(new Set(allAssigned.map((a) => a.examId)));
  } else {
    const facultyAssignments = await db.query.examGroupFaculty.findMany({
      where: eq(examGroupFaculty.facultyId, userId),
    });
    assignedGroupFacultyMap = [...facultyAssignments];
    assignedAssessmentIds = Array.from(
      new Set(facultyAssignments.map((a) => a.examId)),
    );

    // Also check labGroupFaculty for lab assessments where faculty is assigned to sections
    const rawLabAssignments = await db.query.labGroupFaculty.findMany({
      where: eq(labGroupFaculty.facultyId, userId),
      with: {
        group: {
          columns: { id: true, name: true },
        },
      },
    });
    labFacultyMap = rawLabAssignments as any;

    if (labFacultyMap.length > 0) {
      const assignedLabIds = Array.from(
        new Set(labFacultyMap.map((l) => l.labId)),
      );
      const labExams = await db.query.exams.findMany({
        where: and(
          inArray(exams.assessmentType, ASSESSMENT_CATEGORIES),
          inArray(exams.labId, assignedLabIds),
        ),
        columns: { id: true, labId: true },
      });

      for (const lx of labExams) {
        if (!assignedAssessmentIds.includes(lx.id)) {
          assignedAssessmentIds.push(lx.id);
        }
        const relevantLabs = labFacultyMap.filter((l) => l.labId === lx.labId);
        for (const rl of relevantLabs) {
          if (
            !assignedGroupFacultyMap.some(
              (agf) => agf.examId === lx.id && agf.groupId === rl.groupId,
            )
          ) {
            assignedGroupFacultyMap.push({
              examId: lx.id,
              groupId: rl.groupId,
            });
          }
        }
      }
    }

    // Also include external assessments where this faculty is assigned to individual students
    const externalItems = await db.query.exams.findMany({
      where: eq(exams.assessmentType, "external_assessment"),
      columns: { id: true, assessmentType: true, strategyConfig: true },
    });
    for (const ext of externalItems) {
      const indIds = getAuthorizedIndividualStudentIds(ext, userId, false);
      if (indIds.length > 0 && !assignedAssessmentIds.includes(ext.id)) {
        assignedAssessmentIds.push(ext.id);
      }
    }
  }

  if (assignedAssessmentIds.length === 0 && !isAdmin) {
    return [];
  }

  const queryWhere = isAdmin
    ? inArray(exams.assessmentType, ASSESSMENT_CATEGORIES)
    : and(
        inArray(exams.id, assignedAssessmentIds),
        inArray(exams.assessmentType, ASSESSMENT_CATEGORIES),
      );

  const items = await db.query.exams.findMany({
    where: queryWhere,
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
            },
          },
        },
      },
    },
  });

  const now = new Date();

  return items.map((item) => {
    // Collect all groups assigned to this faculty
    const existingGroupMap = new Map<string, any>();
    for (const g of item.groups) {
      existingGroupMap.set(g.groupId, g);
    }

    // Include groups assigned directly or inherited from lab
    const relevantGroupIds = isAdmin
      ? Array.from(existingGroupMap.keys())
      : assignedGroupFacultyMap
          .filter((agf) => agf.examId === item.id)
          .map((agf) => agf.groupId);

    // If folder-backed assessment (lab or coding), also add any sections assigned in labGroupFaculty
    if (!isAdmin && item.labId) {
      const labGroupsForExam = labFacultyMap.filter(
        (l) => l.labId === item.labId,
      );
      for (const lg of labGroupsForExam) {
        if (!relevantGroupIds.includes(lg.groupId)) {
          relevantGroupIds.push(lg.groupId);
        }
      }
    }

    const isExternal = item.assessmentType === "external_assessment";
    const assignedGroups = relevantGroupIds.map((groupId) => {
      const existing = existingGroupMap.get(groupId);
      const labMatch = labFacultyMap.find(
        (l) => l.labId === item.labId && l.groupId === groupId,
      );
      const groupName =
        existing?.group?.name ||
        labMatch?.group?.name ||
        "Assigned Section";

      const rawStart = existing?.startTime ?? (isExternal ? item.startTime : null);
      const rawEnd = existing?.endTime ?? (isExternal ? item.endTime : null);
      const start = rawStart ? new Date(rawStart) : null;
      const end = rawEnd ? new Date(rawEnd) : null;
      let slotStatus: "unscheduled" | "upcoming" | "active" | "ended" =
        "unscheduled";

      if (start && end) {
        if (now < start) slotStatus = "upcoming";
        else if (now <= end) slotStatus = "active";
        else slotStatus = "ended";
      }

      return {
        groupId,
        groupName,
        startTime: start,
        endTime: end,
        pin: existing?.pin || null,
        slotStatus,
      };
    });

    if (isExternal) {
      const allowedIndividualIds = getAuthorizedIndividualStudentIds(
        item,
        userId,
        isAdmin,
      );
      if (allowedIndividualIds.length > 0) {
        const start = item.startTime ? new Date(item.startTime) : null;
        const end = item.endTime ? new Date(item.endTime) : null;
        let slotStatus: "unscheduled" | "upcoming" | "active" | "ended" =
          "unscheduled";
        if (start && end) {
          if (now < start) slotStatus = "upcoming";
          else if (now <= end) slotStatus = "active";
          else slotStatus = "ended";
        }
        assignedGroups.push({
          groupId: "individual",
          groupName: `Individual Students (${allowedIndividualIds.length})`,
          startTime: start,
          endTime: end,
          pin: null,
          slotStatus,
        });
      }
    }

    const totalMarks = (item.gradingConfig as any)?.totalMarks ?? 100;

    return {
      ...item,
      groups: item.groups,
      totalMarks,
      assignedGroups,
    };
  });
}

/**
 * Shared helper to get all group/section IDs a faculty member is authorized to manage
 * for a given assessment (checks direct examGroupFaculty + folder-level labGroupFaculty).
 */
export async function getFacultyAllowedGroupIdsForAssessment(
  userId: string,
  assessmentId: string,
): Promise<string[]> {
  return getFacultyAuthorizedGroupIds(userId, assessmentId);
}

export async function scheduleAssessmentForSection(params: {
  assessmentId: string;
  groupId: string;
  startTime: string;
  endTime: string;
  pin?: string | null;
}) {
  const session = await requireFacultyOrAdmin();
  const userId = session.user.id;
  const isAdmin = session.user.role === "admin";

  const targetAssessment = await db.query.exams.findFirst({
    where: eq(exams.id, params.assessmentId),
    columns: { assessmentType: true },
  });
  if (targetAssessment?.assessmentType === "external_assessment") {
    return {
      success: false,
      error: "Schedule window cannot be modified by faculty for external assessments",
    };
  }

  if (!isAdmin) {
    const allowedGroupIds = await getFacultyAllowedGroupIdsForAssessment(
      userId,
      params.assessmentId,
    );
    if (!allowedGroupIds.includes(params.groupId)) {
      return {
        success: false,
        error: "You are not assigned to manage this section for this assessment",
      };
    }
  }

  const start = new Date(params.startTime);
  const end = new Date(params.endTime);

  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    return { success: false, error: "Invalid start or end date" };
  }

  if (end <= start) {
    return { success: false, error: "End time must be after start time" };
  }

  try {
    const existingSlot = await db.query.examGroups.findFirst({
      where: and(
        eq(examGroups.examId, params.assessmentId),
        eq(examGroups.groupId, params.groupId),
      ),
    });

    if (existingSlot) {
      await db
        .update(examGroups)
        .set({
          startTime: start,
          endTime: end,
          pin: params.pin ? params.pin.trim() : null,
        })
        .where(eq(examGroups.id, existingSlot.id));
    } else {
      await db.insert(examGroups).values({
        examId: params.assessmentId,
        groupId: params.groupId,
        startTime: start,
        endTime: end,
        pin: params.pin ? params.pin.trim() : null,
      });
    }

    // Ensure examGroupFaculty record exists for tracking
    await db
      .insert(examGroupFaculty)
      .values({
        examId: params.assessmentId,
        groupId: params.groupId,
        facultyId: userId,
      })
      .onConflictDoNothing();

    revalidatePath("/faculty/assessments");
    revalidatePath("/admin/assessments");
    revalidatePath("/assessments");

    return { success: true };
  } catch (err: any) {
    console.error("[scheduleAssessmentForSection]", err);
    return { success: false, error: err.message || "Failed to schedule slot" };
  }
}

export async function getAssessmentSubmissions(params: {
  assessmentId: string;
  groupId?: string;
}) {
  const session = await requireFacultyOrAdmin();
  const userId = session.user.id;
  const isAdmin = session.user.role === "admin";

  const assessmentMeta = await db.query.exams.findFirst({
    where: eq(exams.id, params.assessmentId),
    columns: { id: true, assessmentType: true, strategyConfig: true },
  });
  if (!assessmentMeta) {
    return [];
  }

  const allowedIndividualIds = getAuthorizedIndividualStudentIds(
    assessmentMeta,
    userId,
    isAdmin,
  );

  // If faculty, verify assigned groups or individual students
  let allowedGroupIds: string[] = [];
  if (!isAdmin) {
    allowedGroupIds = await getFacultyAllowedGroupIdsForAssessment(
      userId,
      params.assessmentId,
    );

    if (allowedGroupIds.length === 0 && allowedIndividualIds.length === 0) {
      return [];
    }

    if (params.groupId === "individual") {
      if (allowedIndividualIds.length === 0) {
        return [];
      }
    } else if (params.groupId && !allowedGroupIds.includes(params.groupId)) {
      return [];
    }
  }

  let studentUserIds: string[] | undefined = undefined;
  if (params.groupId === "individual") {
    if (allowedIndividualIds.length === 0) {
      return [];
    }
    studentUserIds = allowedIndividualIds;
  } else {
    const targetGroupIds = params.groupId
      ? [params.groupId]
      : allowedGroupIds.length > 0
        ? allowedGroupIds
        : undefined;

    if (targetGroupIds && targetGroupIds.length > 0) {
      const members = await db.query.userGroupMembers.findMany({
        where: inArray(userGroupMembers.groupId, targetGroupIds),
        columns: { userId: true },
      });
      const combined = new Set(members.map((m) => m.userId));
      if (!params.groupId) {
        for (const indId of allowedIndividualIds) {
          combined.add(indId);
        }
      }
      studentUserIds = Array.from(combined);
      if (studentUserIds.length === 0) {
        return [];
      }
    } else if (!isAdmin) {
      // Faculty only assigned to individual students (no groups)
      studentUserIds = allowedIndividualIds;
      if (studentUserIds.length === 0) {
        return [];
      }
    }
  }

  await finalizeExpiredExamAssignments(
    params.assessmentId,
    new Date(),
    studentUserIds,
  );

  const assignmentsList = await db.query.examAssignments.findMany({
    where: and(
      eq(examAssignments.examId, params.assessmentId),
      studentUserIds ? inArray(examAssignments.userId, studentUserIds) : undefined,
    ),
    orderBy: [desc(examAssignments.createdAt)],
    with: {
      user: {
        columns: {
          id: true,
          name: true,
          email: true,
          username: true,
          branch: true,
          section: true,
          semester: true,
        },
      },
      submissions: {
        columns: {
          questionId: true,
          testCasesPassed: true,
          totalTestCases: true,
          verdict: true,
        },
      },
    },
  });

  const activeSessionIds = await getActiveSessionUserIds(
    assignmentsList.map((a) => a.userId),
  );

  return assignmentsList.map((a) => ({
    id: a.id,
    userId: a.userId,
    user: a.user,
    status: a.status,
    score: a.score,
    partScores:
      Array.isArray(a.assignedParts) && a.assignedParts.length > 0
        ? calculateMultiPartScoreBreakdown(
            a.assignedParts,
            a.isTerminated ? [] : a.submissions,
            {
              isExternalAssessment:
                assessmentMeta.assessmentType === "external_assessment",
            },
          )
        : [],
    startedAt: a.startedAt,
    completedAt: a.completedAt,
    createdAt: a.createdAt,
    malpracticeCount: a.malpracticeCount,
    isTerminated: a.isTerminated,
    hasActiveSession: activeSessionIds.has(a.userId),
  }));
}

export async function deleteAssessmentSubmission(assignmentId: string) {
  const session = await requireFacultyOrAdmin();
  const userId = session.user.id;
  const isAdmin = session.user.role === "admin";

  try {
    const assignment = await db.query.examAssignments.findFirst({
      where: eq(examAssignments.id, assignmentId),
      columns: { id: true, examId: true, userId: true },
    });

    if (!assignment) {
      return { success: false, error: "Submission record not found" };
    }

    // Verify faculty permission on this assessment and section / individual student
    if (!isAdmin) {
      const [allowedGroupIds, examMeta] = await Promise.all([
        getFacultyAllowedGroupIdsForAssessment(userId, assignment.examId),
        db.query.exams.findFirst({
          where: eq(exams.id, assignment.examId),
          columns: { assessmentType: true, strategyConfig: true },
        }),
      ]);

      const allowedIndividualIds = examMeta
        ? getAuthorizedIndividualStudentIds(examMeta, userId, false)
        : [];
      const isAllowedIndividual = allowedIndividualIds.includes(
        assignment.userId,
      );

      if (allowedGroupIds.length === 0 && !isAllowedIndividual) {
        return {
          success: false,
          error: "You are not authorized to delete submissions for this assessment",
        };
      }

      if (!isAllowedIndividual) {
        // Verify the student belongs to one of the faculty's assigned sections
        const studentMembership = await db.query.userGroupMembers.findFirst({
          where: and(
            eq(userGroupMembers.userId, assignment.userId),
            inArray(userGroupMembers.groupId, allowedGroupIds),
          ),
        });

        if (!studentMembership) {
          return {
            success: false,
            error: "You are not authorized to delete submissions for students outside your assigned section",
          };
        }
      }
    }

    // Delete malpractice events and question submissions for this assignment first
    await db.delete(malpracticeEvents).where(eq(malpracticeEvents.assignmentId, assignmentId));
    await db.delete(submissions).where(eq(submissions.assignmentId, assignmentId));
    await db.delete(examAssignments).where(eq(examAssignments.id, assignmentId));

    revalidatePath("/faculty/assessments");
    revalidatePath("/admin/assessments");
    revalidatePath("/assessments");

    return { success: true };
  } catch (err: any) {
    console.error("[deleteAssessmentSubmission]", err);
    return {
      success: false,
      error: err.message || "Failed to delete submission",
    };
  }
}

async function resolveFacultyAttendanceAccess(
  assessmentId: string,
  filterGroupId?: string,
) {
  const session = await requireFacultyOrAdmin();
  if (session.user.role !== "faculty") {
    return {
      ok: false as const,
      error: "Only faculty assigned to a section can manage assessment attendance",
    };
  }

  const assessment = await db.query.exams.findFirst({
    where: and(
      eq(exams.id, assessmentId),
      inArray(exams.assessmentType, ASSESSMENT_CATEGORIES),
    ),
    columns: {
      id: true,
      assessmentType: true,
      attendancePosted: true,
      strategyConfig: true,
    },
    with: {
      groups: {
        columns: { groupId: true },
      },
    },
  });

  if (!assessment) {
    return { ok: false as const, error: "Assessment not found" };
  }

  let authorizedGroupIds = await getFacultyAllowedGroupIdsForAssessment(
    session.user.id,
    assessmentId,
  );

  if (assessment.groups.length > 0) {
    const assessmentGroupSet = new Set(assessment.groups.map((g) => g.groupId));
    authorizedGroupIds = authorizedGroupIds.filter((id) =>
      assessmentGroupSet.has(id),
    );
  } else if (assessment.assessmentType === "external_assessment") {
    authorizedGroupIds = [];
  }

  const allowedIndividualIds = getAuthorizedIndividualStudentIds(
    assessment,
    session.user.id,
    false,
  );

  if (authorizedGroupIds.length === 0 && allowedIndividualIds.length === 0) {
    return {
      ok: false as const,
      error: "You are not assigned to any section for this assessment",
    };
  }

  const isIndividualScope = filterGroupId === "individual";
  if (isIndividualScope && allowedIndividualIds.length === 0) {
    return {
      ok: false as const,
      error: "You are not assigned to any individual students for this assessment",
    };
  }

  let targetGroupIds = authorizedGroupIds;
  if (!isIndividualScope && filterGroupId && filterGroupId !== "all") {
    if (!authorizedGroupIds.includes(filterGroupId)) {
      return {
        ok: false as const,
        error: "You are not assigned to manage attendance for this section",
      };
    }
    targetGroupIds = [filterGroupId];
  }

  return {
    ok: true as const,
    assessment,
    authorizedGroupIds,
    allowedIndividualIds,
    targetGroupIds,
    isIndividualScope,
  };
}

function revalidateAssessmentAttendancePaths(assessmentId: string) {
  revalidatePath("/faculty/assessments");
  revalidatePath("/assessments");
  revalidatePath(`/exams/${assessmentId}/onboarding`);
  revalidatePath(`/exams/${assessmentId}/session`);
}

export async function getAvailableAssessmentSections(
  assessmentId: string,
): Promise<{ id: string; name: string }[]> {
  try {
    const access = await resolveFacultyAttendanceAccess(assessmentId);
    if (!access.ok) return [];

    let sectionOptions: { id: string; name: string }[] = [];
    if (access.authorizedGroupIds.length > 0) {
      const groups = await db.query.userGroups.findMany({
        where: inArray(userGroups.id, access.authorizedGroupIds),
        columns: { id: true, name: true },
        orderBy: (g, { asc }) => [asc(g.name)],
      });

      const filtered = groups.filter((g) => {
        const lower = g.name.trim().toLowerCase();
        return lower !== "all" && lower !== "all users" && lower !== "all user";
      });

      sectionOptions = filtered.length > 0 ? filtered : groups;
    }

    if (access.allowedIndividualIds.length > 0) {
      sectionOptions.push({
        id: "individual",
        name: `Individual Students (${access.allowedIndividualIds.length})`,
      });
    }

    return sectionOptions;
  } catch (err) {
    console.error("[getAvailableAssessmentSections]", err);
    return [];
  }
}

export async function getAssessmentAttendance(
  assessmentId: string,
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
      hasActiveSession: boolean;
    }[];
  };
  error?: string;
}> {
  try {
    const access = await resolveFacultyAttendanceAccess(
      assessmentId,
      filterGroupId,
    );
    if (!access.ok) {
      return { success: false, error: access.error };
    }

    const studentMap = new Map<
      string,
      { id: string; name: string; email: string; username: string | null }
    >();

    if (access.isIndividualScope) {
      const indUsers = await db.query.user.findMany({
        where: inArray(user.id, access.allowedIndividualIds),
        columns: {
          id: true,
          name: true,
          email: true,
          username: true,
          role: true,
        },
      });
      for (const u of indUsers) {
        if (u.role !== "admin" && u.role !== "faculty") {
          studentMap.set(u.id, {
            id: u.id,
            name: u.name,
            email: u.email,
            username: u.username,
          });
        }
      }
    } else if (access.targetGroupIds.length > 0) {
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
    }

    const studentIds = Array.from(studentMap.keys());
    let presentSet = new Set<string>();
    let activeSessionIds = new Set<string>();
    let hasSavedSectionAttendance = false;

    if (studentIds.length > 0) {
      const [records, activeIds] = await Promise.all([
        db.query.examAttendance.findMany({
          where: and(
            eq(examAttendance.examId, assessmentId),
            inArray(examAttendance.userId, studentIds),
          ),
        }),
        getActiveSessionUserIds(studentIds),
      ]);
      hasSavedSectionAttendance = records.length > 0;
      presentSet = new Set(
        records.filter((r) => r.present).map((r) => r.userId),
      );
      activeSessionIds = activeIds;
    }

    const students = Array.from(studentMap.values())
      .map((student) => ({
        ...student,
        present: presentSet.has(student.id),
        hasActiveSession: activeSessionIds.has(student.id),
      }))
      .sort((a, b) => {
        const keyA = (a.username || a.name).toLowerCase();
        const keyB = (b.username || b.name).toLowerCase();
        return keyA.localeCompare(keyB);
      });

    let attendancePosted = access.assessment.attendancePosted;
    if (access.assessment.assessmentType === "external_assessment") {
      const postedScopes = getAttendancePostedScopesFromConfig(
        access.assessment.strategyConfig,
      );
      if (postedScopes.length === 0) {
        attendancePosted = access.assessment.attendancePosted;
      } else if (access.isIndividualScope) {
        attendancePosted = postedScopes.includes("individual");
      } else if (filterGroupId && filterGroupId !== "all") {
        attendancePosted = postedScopes.includes(filterGroupId);
      } else {
        const allMyScopes = [
          ...access.authorizedGroupIds,
          ...(access.allowedIndividualIds.length > 0 ? ["individual"] : []),
        ];
        attendancePosted =
          allMyScopes.length > 0 &&
          allMyScopes.every((s) => postedScopes.includes(s));
      }
    }

    return {
      success: true,
      data: {
        attendancePosted,
        hasSavedSectionAttendance,
        students,
      },
    };
  } catch (err) {
    console.error("[getAssessmentAttendance]", err);
    return { success: false, error: "Failed to load assessment attendance" };
  }
}

export async function saveAssessmentAttendance(params: {
  assessmentId: string;
  presentStudentIds: string[];
  filterGroupId?: string;
  allStudentIds?: string[];
}): Promise<{ success: boolean; error?: string }> {
  try {
    const access = await resolveFacultyAttendanceAccess(
      params.assessmentId,
      params.filterGroupId,
    );
    if (!access.ok) {
      return { success: false, error: access.error };
    }

    let targetStudentIds: string[] = [];
    if (access.isIndividualScope) {
      targetStudentIds = [...access.allowedIndividualIds];
    } else if (access.targetGroupIds.length > 0) {
      const members = await db.query.userGroupMembers.findMany({
        where: inArray(userGroupMembers.groupId, access.targetGroupIds),
        with: {
          user: {
            columns: { id: true, role: true },
          },
        },
      });

      targetStudentIds = Array.from(
        new Set(
          members
            .filter(
              (m) =>
                m.user &&
                m.user.role !== "admin" &&
                m.user.role !== "faculty",
            )
            .map((m) => m.userId),
        ),
      );
    }

    if (params.allStudentIds && params.allStudentIds.length > 0) {
      const allowedSet = new Set(params.allStudentIds);
      targetStudentIds = targetStudentIds.filter((id) => allowedSet.has(id));
    }

    const presentSet = new Set(params.presentStudentIds);

    if (targetStudentIds.length > 0) {
      await db
        .insert(examAttendance)
        .values(
          targetStudentIds.map((userId) => ({
            examId: params.assessmentId,
            userId,
            present: presentSet.has(userId),
            markedAt: new Date(),
          })),
        )
        .onConflictDoUpdate({
          target: [examAttendance.examId, examAttendance.userId],
          set: {
            present: sql`excluded.present`,
            markedAt: new Date(),
          },
        });
    }

    revalidateAssessmentAttendancePaths(params.assessmentId);
    return { success: true };
  } catch (err) {
    console.error("[saveAssessmentAttendance]", err);
    return { success: false, error: "Failed to save assessment attendance" };
  }
}

export async function postAssessmentAttendance(
  assessmentId: string,
  filterGroupId?: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const access = await resolveFacultyAttendanceAccess(
      assessmentId,
      filterGroupId,
    );
    if (!access.ok) {
      return { success: false, error: access.error };
    }

    if (access.assessment.assessmentType === "external_assessment") {
      const existingScopes = getAttendancePostedScopesFromConfig(
        access.assessment.strategyConfig,
      );
      const scopesToAdd = access.isIndividualScope
        ? ["individual"]
        : filterGroupId && filterGroupId !== "all"
          ? [filterGroupId]
          : [
              ...access.authorizedGroupIds,
              ...(access.allowedIndividualIds.length > 0
                ? ["individual"]
                : []),
            ];

      const mergedScopes = Array.from(
        new Set([...existingScopes, ...scopesToAdd]),
      );
      const existingConfig =
        access.assessment.strategyConfig &&
        typeof access.assessment.strategyConfig === "object" &&
        !Array.isArray(access.assessment.strategyConfig)
          ? (access.assessment.strategyConfig as Record<string, unknown>)
          : {};

      await db
        .update(exams)
        .set({
          attendancePosted: true,
          strategyConfig: {
            ...existingConfig,
            attendancePostedScopes: mergedScopes,
          } as typeof exams.$inferInsert.strategyConfig,
        })
        .where(eq(exams.id, assessmentId));
    } else {
      await db
        .update(exams)
        .set({ attendancePosted: true })
        .where(eq(exams.id, assessmentId));
    }

    revalidateAssessmentAttendancePaths(assessmentId);
    return { success: true };
  } catch (err) {
    console.error("[postAssessmentAttendance]", err);
    return { success: false, error: "Failed to post assessment attendance" };
  }
}

export async function getFacultyExternalAssessmentViewReport(
  assessmentId: string,
) {
  const session = await requireFacultyOrAdmin();
  return buildExternalAssessmentCdcReportData({
    examId: assessmentId,
    isAdmin: session.user.role === "admin",
    actorUserId: session.user.id,
    actorName: session.user.name,
  });
}