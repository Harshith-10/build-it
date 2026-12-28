import { and, eq, inArray } from "drizzle-orm";
import { AlertCircle } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import OnboardingClient from "@/components/exam/onboarding-client";
import { Button } from "@/components/ui/button";
import { db } from "@/db";
import {
  examAssignments,
  examAttendance,
  examGroups,
  exams,
  userGroupMembers,
} from "@/db/schema";
import { auth } from "@/lib/auth";
import { isNonExamAssessmentType } from "@/lib/assessments";
import { getExamQuestionCount } from "@/lib/exam";
import { checkExternalAssessmentAttendanceAccess } from "@/lib/external-attendance";

interface PageProps {
  params: Promise<{
    examId: string;
  }>;
}

export default async function OnboardingPage({ params }: PageProps) {
  const { examId } = await params;
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    redirect(`/auth/sign-in?callbackURL=/exams/${examId}/onboarding`);
  }

  const userId = session.user.id;

  // 1. Fetch Exam
  const exam = await db.query.exams.findFirst({
    where: eq(exams.id, examId),
  });

  if (!exam) {
    notFound();
  }

  // 2. Attendance Lockout Check
  if (exam.assessmentType === "external_assessment") {
    const access = await checkExternalAssessmentAttendanceAccess(exam, userId);
    if (!access.allowed) {
      if (access.reason === "not_assigned") {
        notFound();
      }
      const isPending = access.reason === "not_posted";
      return (
        <div className="flex h-screen w-screen items-center justify-center bg-background p-4">
          <div className="max-w-md w-full rounded-2xl border border-amber-500/30 bg-amber-500/5 p-8 text-center space-y-5 shadow-lg backdrop-blur-sm">
            <div className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 mb-1">
              <AlertCircle className="h-7 w-7" />
            </div>
            <div className="space-y-2">
              <h2 className="text-2xl font-bold tracking-tight text-foreground">
                {isPending ? "Attendance Pending" : "Attendance Lockout"}
              </h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {isPending ? (
                  <>
                    Your respective faculty has not posted attendance for this
                    external assessment yet. You cannot start until your faculty
                    marks you <span className="font-semibold">Present</span> and
                    posts attendance.
                  </>
                ) : (
                  <>
                    Attendance has been posted for this external assessment and
                    you are not marked{" "}
                    <span className="font-semibold text-destructive">
                      Present
                    </span>
                    . You cannot start or continue this assessment.
                  </>
                )}
              </p>
              <p className="text-xs text-muted-foreground/80">
                If you believe this is an error, please reach out to your
                faculty immediately.
              </p>
            </div>
            <div className="pt-2">
              <Link href="/assessments?category=external_assessment">
                <Button variant="outline" className="w-full">
                  Back to Assessments
                </Button>
              </Link>
            </div>
          </div>
        </div>
      );
    }
  } else if (exam.attendancePosted) {
    const attendance = await db.query.examAttendance.findFirst({
      where: and(
        eq(examAttendance.examId, examId),
        eq(examAttendance.userId, userId),
      ),
    });

    if (attendance && !attendance.present) {
      const isAssessment = isNonExamAssessmentType(exam.assessmentType);
      const backHref = isAssessment ? "/assessments" : "/exams";
      const backLabel = isAssessment ? "Back to Assessments" : "Back to Exams";

      return (
        <div className="flex h-screen w-screen items-center justify-center bg-background p-4">
          <div className="max-w-md w-full rounded-2xl border border-destructive/30 bg-destructive/5 p-8 text-center space-y-5 shadow-lg backdrop-blur-sm">
            <div className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-destructive/10 text-destructive mb-1">
              <AlertCircle className="h-7 w-7" />
            </div>
            <div className="space-y-2">
              <h2 className="text-2xl font-bold tracking-tight text-foreground">
                Attendance Lockout
              </h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Attendance has been posted for this{" "}
                {isAssessment ? "assessment" : "exam"} and you have been marked{" "}
                <span className="font-semibold text-destructive">Absent</span>.
                You cannot start or continue this{" "}
                {isAssessment ? "assessment" : "exam"}.
              </p>
              <p className="text-xs text-muted-foreground/80">
                If you believe this is an error, please reach out to your faculty or exam invigilator immediately.
              </p>
            </div>
            <div className="pt-2">
              <Link href={backHref}>
                <Button variant="outline" className="w-full">
                  {backLabel}
                </Button>
              </Link>
            </div>
          </div>
        </div>
      );
    }
  }

  // 3. Check if student already has an active session — if so, skip PIN prompt
  const existingAssignment = await db.query.examAssignments.findFirst({
    where: and(
      eq(examAssignments.userId, userId),
      eq(examAssignments.examId, examId),
    ),
  });

  // Check section-specific PIN for the active group slot if student belongs to assigned group(s)
  let sectionHasPin = false;
  const userMemberships = await db.query.userGroupMembers.findMany({
    where: eq(userGroupMembers.userId, userId),
    columns: { groupId: true },
  });
  const userGroupIds = userMemberships.map((m) => m.groupId);

  if (userGroupIds.length > 0) {
    const studentGroupSlots = await db.query.examGroups.findMany({
      where: and(
        eq(examGroups.examId, examId),
        inArray(examGroups.groupId, userGroupIds),
      ),
    });
    const now = new Date();
    const activeSlot =
      studentGroupSlots.find((slot) => {
        const startTime = slot.startTime ?? exam.startTime;
        const endTime = slot.endTime ?? exam.endTime;
        return startTime && endTime && now >= startTime && now <= endTime;
      }) ?? studentGroupSlots[0];

    if (activeSlot?.pin) {
      sectionHasPin = true;
    }
  }

  const requiresPin = sectionHasPin && !existingAssignment;
  const questionCount: number = getExamQuestionCount(exam);

  return <OnboardingClient exam={{ ...exam, questionCount, requiresPin }} />;
}
