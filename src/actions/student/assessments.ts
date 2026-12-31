"use server";

import { and, eq, inArray, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import {
  examAssignments,
  examAttendance,
  examGroups,
  exams,
  userGroupMembers,
} from "@/db/schema";
import { auth } from "@/lib/auth";
import {
  ASSESSMENT_CATEGORIES,
  type AssessmentCategory,
} from "@/lib/assessments";
import {
  computeExamTotalMarksFromParts,
  getAttendancePostedScopesFromConfig,
  getMultiPartStrategyParts,
} from "@/lib/coding-parts";
import {
  getExamQuestionCount,
  getExpiredAssignmentCompletedAt,
  getLatestEffectiveEndTime,
} from "@/lib/exam";
import { isStudentIndividuallyAssigned } from "@/lib/external-attendance";

export async function getStudentAssessments() {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    redirect("/auth/sign-in");
  }

  if (session.user.role !== "student") {
    redirect("/redirect");
  }

  const userId = session.user.id;

  const memberships = await db.query.userGroupMembers.findMany({
    where: eq(userGroupMembers.userId, userId),
  });
  const userGroupIds = memberships.map((membership) => membership.groupId);

  const allAssessments = await db.query.exams.findMany({
    where: inArray(exams.assessmentType, ASSESSMENT_CATEGORIES),
    orderBy: (exams, { asc }) => [asc(exams.startTime)],
    with: {
      lab: {
        columns: {
          id: true,
          name: true,
          code: true,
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
      groups: {
        where:
          userGroupIds.length > 0
            ? inArray(examGroups.groupId, userGroupIds)
            : sql`false`,
        with: {
          group: {
            columns: {
              id: true,
              name: true,
            },
          },
        },
      },
    },
  });

  const externalIds = allAssessments
    .filter((a) => a.assessmentType === "external_assessment")
    .map((a) => a.id);

  const [userAssignments, userAttendanceRows] = await Promise.all([
    db.query.examAssignments.findMany({
      where: eq(examAssignments.userId, userId),
      columns: {
        examId: true,
        status: true,
        score: true,
        startedAt: true,
        completedAt: true,
      },
    }),
    externalIds.length > 0
      ? db.query.examAttendance.findMany({
          where: and(
            eq(examAttendance.userId, userId),
            inArray(examAttendance.examId, externalIds),
          ),
          columns: {
            examId: true,
            present: true,
          },
        })
      : Promise.resolve([]),
  ]);

  const assignmentMap = new Map(
    userAssignments.map((assignment) => [assignment.examId, assignment]),
  );
  const attendanceMap = new Map(
    userAttendanceRows.map((row) => [row.examId, row.present]),
  );

  const now = new Date();

  return allAssessments
    .filter(
      (assessment) =>
        assessment.groups.length > 0 ||
        isStudentIndividuallyAssigned(assessment, userId),
    )
    .map((assessment) => {
      // Find active slot or first assigned slot for the student's group
      let effectiveStart = assessment.startTime;
      let effectiveEnd = assessment.endTime;
      let hasPin = assessment.requiresPin;
      let slotGroupName = "";

      if (assessment.groups.length > 0) {
        const activeSlot = assessment.groups.find((g) => {
          const start = g.startTime ?? assessment.startTime;
          const end = g.endTime ?? assessment.endTime;
          return now >= start && now <= end;
        });

        const targetSlot = activeSlot || assessment.groups[0];
        if (targetSlot) {
          if (targetSlot.startTime) effectiveStart = targetSlot.startTime;
          if (targetSlot.endTime) effectiveEnd = targetSlot.endTime;
          if (targetSlot.pin) hasPin = true;
          slotGroupName = targetSlot.group.name;
        }
      } else if (isStudentIndividuallyAssigned(assessment, userId)) {
        slotGroupName = "Individual";
      }

      let status: "upcoming" | "active" | "ended" = "upcoming";
      if (now < effectiveStart) status = "upcoming";
      else if (now <= effectiveEnd) status = "active";
      else status = "ended";

      const assignment = assignmentMap.get(assessment.id);
      const fallbackEndTime = getLatestEffectiveEndTime(
        assessment.endTime,
        assessment.groups.map((g) => g.endTime),
      );
      const isAttemptExpired =
        assignment?.status === "in_progress" &&
        getExpiredAssignmentCompletedAt({
          startedAt: assignment.startedAt,
          durationMinutes: assessment.durationMinutes,
          fallbackEndTime,
          now,
        }) !== null;

      let attendanceBlockedReason:
        | "not_posted"
        | "marked_absent"
        | "not_marked_present"
        | null = null;
      if (assessment.assessmentType === "external_assessment") {
        const studentScopes = assessment.groups.map((g) => g.groupId);
        if (isStudentIndividuallyAssigned(assessment, userId)) {
          studentScopes.push("individual");
        }
        const postedScopes = getAttendancePostedScopesFromConfig(
          assessment.strategyConfig,
        );
        const isPostedForStudent =
          postedScopes.some((s) => studentScopes.includes(s)) ||
          (assessment.attendancePosted && postedScopes.length === 0);

        if (!isPostedForStudent) {
          attendanceBlockedReason = "not_posted";
        } else {
          const present = attendanceMap.get(assessment.id);
          if (present === undefined) {
            attendanceBlockedReason = "not_marked_present";
          } else if (!present) {
            attendanceBlockedReason = "marked_absent";
          }
        }
      }

      const multiParts = getMultiPartStrategyParts(
        assessment.strategyType,
        assessment.strategyConfig,
      );

      const totalMarks = multiParts
        ? computeExamTotalMarksFromParts(multiParts)
        : ((assessment.gradingConfig as any)?.totalMarks ?? 100);

      const questionCount = multiParts
        ? getExamQuestionCount(assessment)
        : ((assessment.strategyConfig as any)?.count ??
          (Array.isArray((assessment.strategyConfig as any)?.exerciseIds)
            ? (assessment.strategyConfig as any).exerciseIds.length
            : null));

      return {
        id: assessment.id,
        title: assessment.title,
        description: assessment.description,
        assessmentType: assessment.assessmentType as AssessmentCategory,
        lab: assessment.lab,
        durationMinutes: assessment.durationMinutes,
        totalMarks,
        questionCount,
        partsCount: multiParts ? multiParts.length : null,
        requiresPin: hasPin,
        startTime: effectiveStart,
        endTime: effectiveEnd,
        status,
        slotGroupName,
        attemptStatus: isAttemptExpired
          ? "completed"
          : assignment?.status || "not_started",
        score: assignment?.score ?? null,
        attendanceBlockedReason,
      };
    });
}
