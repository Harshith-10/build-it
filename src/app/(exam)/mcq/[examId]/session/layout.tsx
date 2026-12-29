import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  gradeAndFinalizeMcqAttempt,
  resolveStudentMcqWindow,
} from "@/actions/student/mcq";
import { McqProtection } from "@/components/mcq/mcq-protection";
import { db } from "@/db";
import { mcqAttempts, mcqExamAttendance } from "@/db/schema/mcq";
import { auth } from "@/lib/auth";
import { buildMcqTimingSnapshot } from "@/lib/mcq";

export default async function McqSessionLayout({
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
    redirect("/auth/sign-in");
  }

  const attempt = await db.query.mcqAttempts.findFirst({
    where: and(
      eq(mcqAttempts.userId, session.user.id),
      eq(mcqAttempts.examId, examId),
    ),
    with: {
      exam: {
        columns: {
          durationMinutes: true,
          endTime: true,
          attendancePosted: true,
        },
      },
    },
  });

  if (!attempt) {
    redirect(`/mcq/${examId}/onboarding`);
  }

  if (attempt.exam.attendancePosted) {
    const attendance = await db.query.mcqExamAttendance.findFirst({
      where: and(
        eq(mcqExamAttendance.examId, examId),
        eq(mcqExamAttendance.userId, session.user.id),
      ),
    });
    if (attendance && !attendance.present) {
      redirect(`/mcq/${examId}/onboarding`);
    }
  }

  if (attempt.status === "completed") {
    redirect(`/mcq/${examId}/results`);
  }

  const resolved = await resolveStudentMcqWindow(examId, session.user.id);
  const timing = buildMcqTimingSnapshot({
    startedAt: attempt.startedAt,
    durationMinutes: attempt.exam.durationMinutes,
    windowEndTime: resolved?.effectiveEnd ?? attempt.exam.endTime,
  });

  if (timing?.phase === "expired") {
    const expiredCompletedAt = new Date(
      Math.min(timing.graceDeadlineMs, timing.serverNowMs),
    );
    await gradeAndFinalizeMcqAttempt(attempt.id, expiredCompletedAt);
    redirect(`/mcq/${examId}/results`);
  }

  return (
    <>
      <McqProtection attemptId={attempt.id} />
      {children}
    </>
  );
}
