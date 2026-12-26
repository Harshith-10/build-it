import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ExamResultsView } from "@/components/exam/exam-results-view";
import { db } from "@/db";
import { examAssignments } from "@/db/schema";
import { auth } from "@/lib/auth";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function StudentAssessmentResultsPage({
  params,
}: {
  params: Promise<{ folderId: string; assessmentId: string }>;
}) {
  const { folderId, assessmentId } = await params;
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    redirect("/auth/sign-in");
  }

  if (session.user.role !== "student") {
    redirect("/redirect");
  }

  if (!UUID_RE.test(assessmentId)) {
    notFound();
  }

  const assignment = await db.query.examAssignments.findFirst({
    where: and(
      eq(examAssignments.examId, assessmentId),
      eq(examAssignments.userId, session.user.id),
    ),
    with: {
      exam: true,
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

  if (!assignment) {
    notFound();
  }

  const isAssessment =
    assignment.exam.assessmentType === "lab_assessment" ||
    assignment.exam.assessmentType === "coding_assessment";
  const resolvedFolderId = assignment.exam.labId || "general";

  if (!isAssessment || resolvedFolderId !== folderId) {
    notFound();
  }

  return (
    <ExamResultsView
      exam={assignment.exam}
      assignment={assignment}
      returnHref={`/assessments/${folderId}`}
      returnLabel="Return to Assessments"
      fullHeight={false}
    />
  );
}
