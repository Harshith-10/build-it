import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ExamProtection } from "@/components/exam/exam-protection";
import { db } from "@/db";
import { examAssignments, examAttendance } from "@/db/schema";
import { auth } from "@/lib/auth";
import { isNonExamAssessmentType } from "@/lib/assessments";
import { buildExamTimingSnapshot } from "@/lib/exam";
import { checkExternalAssessmentAttendanceAccess } from "@/lib/external-attendance";

export default async function SessionLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ examId: string }>;
}) {
  const { examId } = await params;
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    redirect(`/auth/sign-in?callbackURL=/exams/${examId}/session`);
  }

  const assignment = await db.query.examAssignments.findFirst({
    where: and(
      eq(examAssignments.userId, session.user.id),
      eq(examAssignments.examId, examId),
    ),
    with: {
      exam: {
        columns: {
          id: true,
          durationMinutes: true,
          attendancePosted: true,
          assessmentType: true,
          labId: true,
          strategyConfig: true,
        },
      },
    },
  });
  if (!assignment) {
    redirect(`/exams/${examId}/onboarding`);
  }

  if (assignment.exam.assessmentType === "external_assessment") {
    const access = await checkExternalAssessmentAttendanceAccess(
      assignment.exam,
      session.user.id,
    );
    if (!access.allowed) {
      redirect(`/exams/${examId}/onboarding`);
    }
  } else if (assignment.exam.attendancePosted) {
    const attendance = await db.query.examAttendance.findFirst({
      where: and(
        eq(examAttendance.examId, examId),
        eq(examAttendance.userId, session.user.id),
      ),
    });
    if (attendance && !attendance.present) {
      redirect(`/exams/${examId}/onboarding`);
    }
  }

  const isAssessment = isNonExamAssessmentType(
    assignment.exam.assessmentType,
  );
  const resultsPath = isAssessment
    ? `/assessments/${assignment.exam.labId || "general"}/${examId}/results`
    : `/exams/${examId}/results`;

  if (assignment.status === "completed") {
    redirect(resultsPath);
  }

  const timing = buildExamTimingSnapshot({
    startedAt: assignment.startedAt,
    durationMinutes: assignment.exam.durationMinutes,
  });

  if (timing?.phase === "expired") {
    await db
      .update(examAssignments)
      .set({
        status: "completed",
        completedAt: new Date(),
      })
      .where(eq(examAssignments.id, assignment.id));

    redirect(resultsPath);
  }

  return (
    <>
      <ExamProtection assignmentId={assignment.id} />
      {children}
    </>
  );
}
