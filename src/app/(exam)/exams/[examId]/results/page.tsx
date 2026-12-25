import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ExamResultsView } from "@/components/exam/exam-results-view";
import { db } from "@/db";
import { examAssignments } from "@/db/schema";
import { auth } from "@/lib/auth";

interface ResultsPageProps {
  params: Promise<{
    examId: string;
  }>;
}

export default async function ResultsPage({ params }: ResultsPageProps) {
  const { examId } = await params;
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    redirect("/auth/sign-in");
  }

  const assignment = await db.query.examAssignments.findFirst({
    where: and(
      eq(examAssignments.examId, examId),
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

  return <ExamResultsView exam={assignment.exam} assignment={assignment} />;
}
