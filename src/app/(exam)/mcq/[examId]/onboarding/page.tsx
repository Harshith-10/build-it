import { and, eq } from "drizzle-orm";
import { AlertCircle } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { resolveStudentMcqWindow } from "@/actions/student/mcq";
import { McqOnboardingClient } from "@/components/mcq/mcq-onboarding-client";
import { Button } from "@/components/ui/button";
import { db } from "@/db";
import { mcqAttempts, mcqExamAttendance } from "@/db/schema/mcq";
import { auth } from "@/lib/auth";

export default async function McqOnboardingPage({
  params,
}: {
  params: Promise<{ examId: string }>;
}) {
  const { examId } = await params;
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    redirect("/auth/sign-in");
  }

  const userId = session.user.id;
  const resolved = await resolveStudentMcqWindow(examId, userId);
  if (!resolved) {
    notFound();
  }

  const { exam, effectiveStart, effectiveEnd } = resolved;

  // PR-71 Attendance Lockout Check (per assigned section)
  if (resolved.attendancePosted) {
    const attendance = await db.query.mcqExamAttendance.findFirst({
      where: and(
        eq(mcqExamAttendance.examId, examId),
        eq(mcqExamAttendance.userId, userId),
      ),
    });

    if (attendance && !attendance.present) {
      return (
        <div className="flex h-screen w-screen items-center justify-center bg-background p-4">
          <div className="max-w-md w-full rounded-2xl border border-destructive/30 bg-destructive/5 p-8 text-center space-y-5 shadow-lg">
            <div className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-destructive/10 text-destructive mb-1">
              <AlertCircle className="h-7 w-7" />
            </div>
            <div className="space-y-2">
              <h2 className="text-2xl font-bold tracking-tight">
                Attendance Lockout
              </h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Attendance has been posted for this MCQ exam and you have been
                marked{" "}
                <span className="font-semibold text-destructive">Absent</span>.
                You cannot start or continue this examination.
              </p>
              <p className="text-xs text-muted-foreground/80">
                If you believe this is an error, please reach out to your
                faculty immediately.
              </p>
            </div>
            <div className="pt-2">
              <Link href="/mcq">
                <Button variant="outline" className="w-full">
                  Back to MCQ Exams
                </Button>
              </Link>
            </div>
          </div>
        </div>
      );
    }
  }

  const existingAttempt = await db.query.mcqAttempts.findFirst({
    where: and(eq(mcqAttempts.examId, examId), eq(mcqAttempts.userId, userId)),
  });

  if (existingAttempt?.status === "completed") {
    redirect(`/mcq/${examId}/results`);
  }

  const now = new Date();
  if (!existingAttempt && (now < effectiveStart || now > effectiveEnd)) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-background p-4">
        <div className="max-w-md w-full rounded-2xl border p-8 text-center space-y-4">
          <h2 className="text-xl font-bold">
            {now < effectiveStart
              ? "Exam Has Not Started Yet"
              : "Exam Window Has Ended"}
          </h2>
          <p className="text-sm text-muted-foreground">
            {now < effectiveStart
              ? "Please return when your scheduled exam window begins."
              : "The scheduled window for this MCQ examination has closed."}
          </p>
          <Link href="/mcq">
            <Button variant="outline" className="w-full">
              Back to MCQ Exams
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-muted/30 p-4">
      <McqOnboardingClient
        isResume={existingAttempt?.status === "in_progress"}
        exam={{
          id: exam.id,
          title: exam.title,
          description: exam.description,
          durationMinutes: exam.durationMinutes,
          timePerQuestionMinutes: exam.timePerQuestionMinutes,
          questionCount: exam.questionCount,
          totalMarks: Number(
            (exam.questionCount * exam.marksPerQuestion).toFixed(2),
          ),
          requireShieldIt: exam.requireShieldIt,
        }}
      />
    </div>
  );
}
