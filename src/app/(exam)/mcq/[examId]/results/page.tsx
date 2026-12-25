import { and, eq, inArray } from "drizzle-orm";
import { AlertTriangle, ArrowLeft, Clock, Lock, Trophy } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { McqMarkdown } from "@/components/mcq/mcq-markdown";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { LocalDateTimeText } from "@/components/ui/local-date-time-text";
import { ReturnToDashboardButton } from "@/app/(exam)/exams/[examId]/results/return-to-dashboard-button";
import { db } from "@/db";
import { mcqAttempts, mcqQuestions } from "@/db/schema/mcq";
import { auth } from "@/lib/auth";
import {
  computeMcqAnswerReleaseTime,
  normalizeMcqSelectedOptions,
  resolveCorrectOptions,
  resolveQuestionType,
  scoreMcqQuestion,
  stripMcqMultiSelectHint,
} from "@/lib/mcq";
import { cn } from "@/lib/utils";

const DISPLAY_LABELS = ["A", "B", "C", "D", "E", "F"] as const;

export default async function McqResultsPage({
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

  const attempt = await db.query.mcqAttempts.findFirst({
    where: and(
      eq(mcqAttempts.examId, examId),
      eq(mcqAttempts.userId, session.user.id),
    ),
    with: {
      exam: {
        with: {
          groups: {
            columns: { endTime: true },
          },
        },
      },
      answers: true,
    },
  });

  if (!attempt) {
    notFound();
  }

  if (attempt.status !== "completed") {
    redirect(`/mcq/${examId}/session`);
  }

  const answerReleaseTime = computeMcqAnswerReleaseTime({
    examEndTime: attempt.exam.endTime,
    groupEndTimes: attempt.exam.groups.map((g) => g.endTime),
    durationMinutes: attempt.exam.durationMinutes,
  });
  const now = new Date();
  const isAnswerKeyUnlocked = now > answerReleaseTime;

  const totalQuestions = attempt.assignedQuestions.length;
  const totalMarks = Number(
    (totalQuestions * attempt.exam.marksPerQuestion).toFixed(2),
  );
  const percentage =
    totalMarks > 0 ? Math.round((attempt.score / totalMarks) * 100) : 0;

  const durationSeconds =
    attempt.startedAt && attempt.completedAt
      ? Math.max(
          0,
          Math.floor(
            (new Date(attempt.completedAt).getTime() -
              new Date(attempt.startedAt).getTime()) /
              1000,
          ),
        )
      : null;

  const formattedDuration =
    durationSeconds !== null
      ? `${Math.floor(durationSeconds / 60)}m ${durationSeconds % 60}s`
      : "-";

  const assignedIds = attempt.assignedQuestions.map((s) => s.questionId);
  const questionRows =
    isAnswerKeyUnlocked && assignedIds.length > 0
      ? await db.query.mcqQuestions.findMany({
          where: inArray(mcqQuestions.id, assignedIds),
        })
      : [];

  const questionMap = new Map(questionRows.map((q) => [q.id, q]));
  const answerMap = new Map(attempt.answers.map((a) => [a.questionId, a]));

  return (
    <div className="min-h-screen bg-muted/20 p-4 md:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <Link
              href="/mcq"
              className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to MCQ Exams
            </Link>
            <h1 className="text-2xl font-bold tracking-tight">
              {attempt.exam.title} — Results
            </h1>
            {attempt.completedAt && (
              <p className="text-xs text-muted-foreground">
                Submitted{" "}
                <LocalDateTimeText
                  value={attempt.completedAt}
                  options={{
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    hour: "numeric",
                    minute: "numeric",
                  }}
                />
              </p>
            )}
          </div>

          <Badge
            variant={isAnswerKeyUnlocked ? "default" : "secondary"}
            className="py-1 px-3"
          >
            {isAnswerKeyUnlocked ? (
              "Exam Ended • Answer Key Unlocked"
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <Lock className="h-3 w-3" />
                Answer Key Unlocks After{" "}
                <LocalDateTimeText
                  value={answerReleaseTime}
                  options={{
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    hour: "numeric",
                    minute: "numeric",
                  }}
                />
              </span>
            )}
          </Badge>
        </div>

        {attempt.isTerminated && (
          <Card className="border-destructive/40 bg-destructive/5">
            <CardContent className="pt-4 flex items-center gap-3 text-sm text-destructive">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <span>
                This exam attempt was terminated due to repeated security
                violations. Score was set to 0.
              </span>
            </CardContent>
          </Card>
        )}

        {/* Summary Cards */}
        <div className="grid grid-cols-2 gap-3">
          <Card>
            <CardHeader className="pb-1 pt-4">
              <CardDescription className="text-xs flex items-center gap-1.5">
                <Trophy className="h-3.5 w-3.5 text-primary" /> Total Score
              </CardDescription>
            </CardHeader>
            <CardContent className="pb-4">
              <div className="text-2xl font-bold">
                {attempt.score} / {totalMarks}
              </div>
              <div className="text-xs text-muted-foreground">
                {percentage}% • No negative marking
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-1 pt-4">
              <CardDescription className="text-xs flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" /> Time Taken
              </CardDescription>
            </CardHeader>
            <CardContent className="pb-4">
              <div className="text-2xl font-bold">{formattedDuration}</div>
              <div className="text-xs text-muted-foreground">
                Duration: {attempt.exam.durationMinutes} mins
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Answer Key Section */}
        {!isAnswerKeyUnlocked ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Lock className="h-4 w-4 text-muted-foreground" />
                Answer Key Locked Until Exam Window Ends
              </CardTitle>
              <CardDescription>
                Your score has been recorded. Correct answers will be visible
                here automatically after{" "}
                <LocalDateTimeText
                  value={answerReleaseTime}
                  options={{
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    hour: "numeric",
                    minute: "numeric",
                  }}
                />
                .
              </CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold">Question Review</h2>
            {attempt.assignedQuestions.map((slot, idx) => {
              const q = questionMap.get(slot.questionId);
              if (!q) return null;
              const ans = answerMap.get(slot.questionId);
              const correctOptions = resolveCorrectOptions(q);
              const selectedOptions = normalizeMcqSelectedOptions(
                ans?.selectedOptions,
                ans?.selectedOption,
              );
              const qType = resolveQuestionType({
                questionType: q.questionType,
                correctOptions,
              });
              const scored = scoreMcqQuestion({
                selectedOptions,
                correctOptions,
                marksPerQuestion: attempt.exam.marksPerQuestion,
              });
              const optionTexts = {
                A: q.optionA,
                B: q.optionB,
                C: q.optionC,
                D: q.optionD,
                E: q.optionE ?? "",
                F: q.optionF ?? "",
              };
              const visibleOptionKeys = slot.optionOrder.filter(
                (canonicalKey) => optionTexts[canonicalKey].trim().length > 0,
              );

              return (
                <Card key={q.id}>
                  <CardHeader className="pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CardTitle className="text-sm">
                          Question {idx + 1}
                        </CardTitle>
                        {qType === "multi" && (
                          <Badge variant="secondary" className="text-[10px]">
                            Multiple Correct
                          </Badge>
                        )}
                      </div>
                      {scored.isFullyCorrect ? (
                        <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">
                          Correct • +{scored.earnedMarks} Marks
                        </Badge>
                      ) : scored.isPartiallyCorrect ? (
                        <Badge className="bg-amber-500 text-black hover:bg-amber-500">
                          Partial Credit • +{scored.earnedMarks} /{" "}
                          {attempt.exam.marksPerQuestion} Marks
                        </Badge>
                      ) : selectedOptions.length === 0 ? (
                        <Badge variant="outline">Skipped • 0 Marks</Badge>
                      ) : (
                        <Badge variant="destructive">Incorrect • 0 Marks</Badge>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <McqMarkdown
                      content={
                        qType === "multi"
                          ? stripMcqMultiSelectHint(q.questionText)
                          : q.questionText
                      }
                    />
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {visibleOptionKeys.map((canonicalKey, optIdx) => {
                        const isThisCorrect =
                          correctOptions.includes(canonicalKey);
                        const isThisSelected =
                          selectedOptions.includes(canonicalKey);

                        return (
                          <div
                            key={canonicalKey}
                            className={cn(
                              "rounded-lg border p-3 text-xs flex items-start gap-2.5",
                              isThisCorrect
                                ? "border-emerald-500 bg-emerald-500/10"
                                : isThisSelected
                                  ? "border-destructive bg-destructive/10"
                                  : "bg-background",
                            )}
                          >
                            <span className="font-mono font-bold shrink-0 mt-0.5">
                              {DISPLAY_LABELS[optIdx]}.
                            </span>
                            <div className="flex-1 min-w-0">
                              <McqMarkdown
                                content={optionTexts[canonicalKey]}
                              />
                            </div>
                            {isThisCorrect && (
                              <Badge
                                variant="outline"
                                className="border-emerald-500 text-emerald-600 dark:text-emerald-400 shrink-0 text-[10px]"
                              >
                                {isThisSelected ? "Your Answer ✓" : "Correct ✓"}
                              </Badge>
                            )}
                            {!isThisCorrect && isThisSelected && (
                              <Badge
                                variant="outline"
                                className="border-destructive text-destructive shrink-0 text-[10px]"
                              >
                                Your Answer ✗
                              </Badge>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}

        <div className="flex justify-center pt-2">
          <ReturnToDashboardButton
            href="/mcq"
            label="Return to MCQ Examinations"
          />
        </div>
      </div>
    </div>
  );
}
