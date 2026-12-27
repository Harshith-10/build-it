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
import { calculateMultiPartScoreBreakdown } from "@/lib/coding-parts";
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
          inArray(exams.assessmentType, [
            "lab_assessment",
            "coding_assessment",
          ]),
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
  }

  if (assignedAssessmentIds.length === 0 && !isAdmin) {
    return [];
  }

  const queryWhere = isAdmin
    ? inArray(exams.assessmentType, ["lab_assessment", "coding_assessment"])
    : and(
        inArray(exams.id, assignedAssessmentIds),
        inArray(exams.assessmentType, ["lab_assessment", "coding_assessment"]),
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

    const assignedGroups = relevantGroupIds.map((groupId) => {
      const existing = existingGroupMap.get(groupId);
      const labMatch = labFacultyMap.find(
        (l) => l.labId === item.labId && l.groupId === groupId,
      );
      const groupName =
        existing?.group?.name ||
        labMatch?.group?.name ||
        "Assigned Section";

      const start = existing?.startTime ? new Date(existing.startTime) : null;
      const end = existing?.endTime ? new Date(existing.endTime) : null;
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
  const directAssigned = await db.query.examGroupFaculty.findMany({
    where: and(
      eq(examGroupFaculty.examId, assessmentId),
      eq(examGroupFaculty.facultyId, userId),
    ),
    columns: { groupId: true },
  });
  const allowedGroupIds = new Set<string>(directAssigned.map((a) => a.groupId));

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

  // If faculty, verify assigned groups
  let allowedGroupIds: string[] = [];
  if (!isAdmin) {
    allowedGroupIds = await getFacultyAllowedGroupIdsForAssessment(
      userId,
      params.assessmentId,
    );

    if (allowedGroupIds.length === 0) {
      return [];
    }

    if (params.groupId && !allowedGroupIds.includes(params.groupId)) {
      return [];
    }
  }

  const targetGroupIds = params.groupId
    ? [params.groupId]
    : allowedGroupIds.length > 0
      ? allowedGroupIds
      : undefined;

  // Find students in these group(s)
  let studentUserIds: string[] | undefined = undefined;
  if (targetGroupIds && targetGroupIds.length > 0) {
    const members = await db.query.userGroupMembers.findMany({
      where: inArray(userGroupMembers.groupId, targetGroupIds),
      columns: { userId: true },
    });
    studentUserIds = Array.from(new Set(members.map((m) => m.userId)));
    if (studentUserIds.length === 0) {
      return [];
    }
  }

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
        ? calculateMultiPartScoreBreakdown(a.assignedParts, a.submissions)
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

    // Verify faculty permission on this assessment and section
    if (!isAdmin) {
      const allowedGroupIds = await getFacultyAllowedGroupIdsForAssessment(
        userId,
        assignment.examId,
      );

      if (allowedGroupIds.length === 0) {
        return {
          success: false,
          error: "You are not authorized to delete submissions for this assessment",
        };
      }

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
      inArray(exams.assessmentType, ["lab_assessment", "coding_assessment"]),
    ),
    columns: {
      id: true,
      attendancePosted: true,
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
  }

  if (authorizedGroupIds.length === 0) {
    return {
      ok: false as const,
      error: "You are not assigned to any section for this assessment",
    };
  }

  let targetGroupIds = authorizedGroupIds;
  if (filterGroupId && filterGroupId !== "all") {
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
    targetGroupIds,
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

    const groups = await db.query.userGroups.findMany({
      where: inArray(userGroups.id, access.authorizedGroupIds),
      columns: { id: true, name: true },
      orderBy: (g, { asc }) => [asc(g.name)],
    });

    const filtered = groups.filter((g) => {
      const lower = g.name.trim().toLowerCase();
      return lower !== "all" && lower !== "all users" && lower !== "all user";
    });

    return filtered.length > 0 ? filtered : groups;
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

    return {
      success: true,
      data: {
        attendancePosted: access.assessment.attendancePosted,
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

    const members = await db.query.userGroupMembers.findMany({
      where: inArray(userGroupMembers.groupId, access.targetGroupIds),
      with: {
        user: {
          columns: { id: true, role: true },
        },
      },
    });

    let targetStudentIds = Array.from(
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
): Promise<{ success: boolean; error?: string }> {
  try {
    const access = await resolveFacultyAttendanceAccess(assessmentId);
    if (!access.ok) {
      return { success: false, error: access.error };
    }

    await db
      .update(exams)
      .set({ attendancePosted: true })
      .where(eq(exams.id, assessmentId));

    revalidateAssessmentAttendancePaths(assessmentId);
    return { success: true };
  } catch (err) {
    console.error("[postAssessmentAttendance]", err);
    return { success: false, error: "Failed to post assessment attendance" };
  }
}
