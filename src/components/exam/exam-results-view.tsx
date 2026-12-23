import { inArray } from "drizzle-orm";
import { CheckCircle2, Clock3, ListChecks, Trophy } from "lucide-react";
import { ReturnToDashboardButton } from "@/app/(exam)/exams/[examId]/results/return-to-dashboard-button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { db } from "@/db";
import { type GradingConfigMap, questions } from "@/db/schema";
import type { AssignedExamPart } from "@/lib/coding-parts";

interface ExamResultsViewProps {
  exam: {
    id: string;
    title: string;
    assessmentType: string;
    labId: string | null;
    gradingStrategy: string;
    gradingConfig: unknown;
  };
  assignment: {
    score: number | null;
    assignedQuestionIds: unknown;
    assignedParts?: unknown;
    startedAt: Date | null;
    completedAt: Date | null;
    submissions: Array<{ questionId: string }>;
  };
  returnHref?: string;
  returnLabel?: string;
  fullHeight?: boolean;
}

/**
 * Shared completion and score summary card used by both Exam and Assessment results routes.
 */
export async function ExamResultsView({
  exam,
  assignment,
  returnHref,
  returnLabel,
  fullHeight = true,
}: ExamResultsViewProps) {
  const isAssessment =
    exam.assessmentType === "lab_assessment" ||
    exam.assessmentType === "coding_assessment";

  const score = assignment.score || 0;
  const questionsAttempted = new Set(
    assignment.submissions.map((s) => s.questionId),
  ).size;
  const assignedQuestionIds =
    (assignment.assignedQuestionIds as string[]) || [];
  const totalQuestions = assignedQuestionIds.length;

  let totalPossibleScore = 0;
  const gradingStrategy = exam.gradingStrategy;
  const gradingConfig =
    exam.gradingConfig as GradingConfigMap[keyof GradingConfigMap];

  if (gradingStrategy === "linear") {
    const config = gradingConfig as GradingConfigMap["linear"];
    totalPossibleScore = totalQuestions * (config?.totalMarks || 0);
  } else if (gradingStrategy === "difficulty_based") {
    const config = gradingConfig as GradingConfigMap["difficulty_based"];

    if (assignedQuestionIds.length > 0) {
      const questionDetails = await db.query.questions.findMany({
        where: inArray(questions.id, assignedQuestionIds),
        columns: {
          difficulty: true,
        },
      });

      const difficultyMarks = {
        easy: config?.easyWeight || 0,
        medium: config?.mediumWeight || 0,
        hard: config?.hardWeight || 0,
      };

      for (const q of questionDetails) {
        totalPossibleScore += difficultyMarks[q.difficulty] || 0;
      }
    }
  } else if (gradingStrategy === "count_based") {
    const config = gradingConfig as GradingConfigMap["count_based"];
    const thresholds = (config?.thresholds || []) as {
      count: number;
      marks: number;
    }[];

    if (thresholds.length > 0) {
      totalPossibleScore = Math.max(...thresholds.map((r) => r.marks));
    }
  } else if (gradingStrategy === "multi_part") {
    const config = gradingConfig as GradingConfigMap["multi_part"];
    const assignedPartsList = Array.isArray(assignment.assignedParts)
      ? (assignment.assignedParts as AssignedExamPart[])
      : null;
    totalPossibleScore =
      config?.totalMarks ??
      (assignedPartsList
        ? assignedPartsList.reduce((sum, p) => sum + (p.totalMarks || 0), 0)
        : 0);
  } else {
    totalPossibleScore = 50;
  }

  const assignedPartsList = Array.isArray(assignment.assignedParts)
    ? (assignment.assignedParts as AssignedExamPart[])
    : null;
  const attemptedQuestionIdSet = new Set(
    assignment.submissions.map((s) => s.questionId),
  );

  const scorePercent =
    totalPossibleScore > 0
      ? Math.max(
          0,
          Math.min(100, Math.round((score / totalPossibleScore) * 100)),
        )
      : 0;

  const attemptedPercent =
    totalQuestions > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round((questionsAttempted / totalQuestions) * 100),
          ),
        )
      : 0;

  const completionSeconds =
    assignment.completedAt && assignment.startedAt
      ? Math.max(
          0,
          Math.floor(
            (assignment.completedAt.getTime() -
              assignment.startedAt.getTime()) /
              1000,
          ),
        )
      : null;

  const timeTaken =
    completionSeconds !== null
      ? (() => {
          const minutes = Math.floor(completionSeconds / 60);
          const hours = Math.floor(minutes / 60);
          const remainingMinutes = minutes % 60;

          if (hours > 0) {
            return `${hours}h ${remainingMinutes}m`;
          }

          return `${Math.max(1, minutes)} min`;
        })()
      : "--";

  const resolvedReturnHref =
    returnHref ??
    (isAssessment ? `/assessments/${exam.labId || "general"}` : "/exams");
  const resolvedReturnLabel =
    returnLabel ??
    (isAssessment ? "Return to Assessments" : "Return to Dashboard");

  return (
    <div
      className={`mx-auto flex w-full max-w-4xl items-center p-4 sm:p-6 ${
        fullHeight ? "min-h-screen" : "flex-1"
      }`}
    >
      <Card className="w-full">
        <CardHeader className="text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-green-100 dark:bg-green-900/30">
            <CheckCircle2 className="h-6 w-6 text-green-600 dark:text-green-400" />
          </div>
          <CardTitle className="text-2xl">
            {isAssessment ? "Assessment Completed" : "Exam Completed"}
          </CardTitle>
          <CardDescription>
            You have successfully submitted {exam.title}.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          <div className="rounded-lg border p-5 text-center">
            <div className="text-sm text-muted-foreground">Total Score</div>
            <div className="mt-1 text-5xl font-bold tracking-tight">
              {score}
              <span className="text-2xl text-muted-foreground">
                /{totalPossibleScore}
              </span>
            </div>
            <div className="mt-4 space-y-2 text-left">
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Performance</span>
                <span className="font-medium">{scorePercent}%</span>
              </div>
              <Progress value={scorePercent} className="h-2" />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Card>
              <CardContent className="flex items-center justify-between p-4">
                <div>
                  <p className="text-xs text-muted-foreground">
                    Questions Attempted
                  </p>
                  <p className="mt-1 text-xl font-semibold">
                    {questionsAttempted} / {totalQuestions}
                  </p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Completion rate: {attemptedPercent}%
                  </p>
                </div>
                <ListChecks className="h-5 w-5 text-muted-foreground" />
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex items-center justify-between p-4">
                <div>
                  <p className="text-xs text-muted-foreground">Time Taken</p>
                  <p className="mt-1 text-xl font-semibold">{timeTaken}</p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {isAssessment
                      ? "Based on assessment session timestamps"
                      : "Based on exam session timestamps"}
                  </p>
                </div>
                <Clock3 className="h-5 w-5 text-muted-foreground" />
              </CardContent>
            </Card>
          </div>

          {assignedPartsList && assignedPartsList.length > 0 && (
            <div className="space-y-2 rounded-lg border p-4">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                Parts Summary
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {assignedPartsList.map((part) => {
                  const attemptedInPart = part.questions.filter((q) =>
                    attemptedQuestionIdSet.has(q.questionId),
                  ).length;
                  return (
                    <div
                      key={part.partId}
                      className="flex items-center justify-between rounded-md border bg-muted/20 px-3 py-2 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="font-medium truncate">{part.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {attemptedInPart} / {part.questions.length} attempted
                        </p>
                      </div>
                      <Badge variant="secondary" className="shrink-0">
                        {part.totalMarks} Marks
                      </Badge>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-center gap-2 rounded-md bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
            <Trophy className="h-4 w-4" />
            Keep practicing to improve your consistency.
          </div>
        </CardContent>

        <CardFooter className="justify-center">
          <ReturnToDashboardButton
            href={resolvedReturnHref}
            label={resolvedReturnLabel}
          />
        </CardFooter>
      </Card>
    </div>
  );
}
