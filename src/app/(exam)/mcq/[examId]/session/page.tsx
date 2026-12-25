import { and, eq, inArray } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { resolveStudentMcqWindow } from "@/actions/student/mcq";
import {
  type McqSessionQuestion,
  McqSessionShell,
} from "@/components/mcq/mcq-session-shell";
import { db } from "@/db";
import { mcqAttemptAnswers, mcqAttempts, mcqQuestions } from "@/db/schema/mcq";
import { auth } from "@/lib/auth";
import {
  buildMcqTimingSnapshot,
  normalizeMcqSelectedOptions,
  stripMcqMultiSelectHint,
} from "@/lib/mcq";

const DISPLAY_LABELS = ["A", "B", "C", "D", "E", "F"] as const;

export default async function McqSessionPage({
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
      eq(mcqAttempts.userId, session.user.id),
      eq(mcqAttempts.examId, examId),
    ),
    with: {
      exam: {
        columns: {
          title: true,
          durationMinutes: true,
          timePerQuestionMinutes: true,
          marksPerQuestion: true,
          endTime: true,
          requireShieldIt: true,
        },
      },
    },
  });

  if (!attempt) {
    redirect(`/mcq/${examId}/onboarding`);
  }

  const assignedIds = attempt.assignedQuestions.map((s) => s.questionId);
  if (assignedIds.length === 0) {
    return (
      <div className="flex h-screen items-center justify-center">
        No MCQ questions assigned.
      </div>
    );
  }

  // Explicitly select only safe columns — NEVER leak correctOption / correctOptions during session
  const [questionRows, savedAnswers, resolvedWindow] = await Promise.all([
    db.query.mcqQuestions.findMany({
      where: inArray(mcqQuestions.id, assignedIds),
      columns: {
        id: true,
        questionText: true,
        optionA: true,
        optionB: true,
        optionC: true,
        optionD: true,
        optionE: true,
        optionF: true,
        questionType: true,
      },
    }),
    db.query.mcqAttemptAnswers.findMany({
      where: eq(mcqAttemptAnswers.attemptId, attempt.id),
    }),
    resolveStudentMcqWindow(examId, session.user.id),
  ]);

  const questionMap = new Map(questionRows.map((q) => [q.id, q]));
  const answerMap = new Map(savedAnswers.map((a) => [a.questionId, a]));

  const sessionQuestions: McqSessionQuestion[] = attempt.assignedQuestions
    .map((slot): McqSessionQuestion | null => {
      const q = questionMap.get(slot.questionId);
      if (!q) return null;
      const saved = answerMap.get(slot.questionId);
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
      const isMulti = q.questionType === "multi";
      return {
        questionId: q.id,
        questionText: isMulti
          ? stripMcqMultiSelectHint(q.questionText)
          : q.questionText,
        questionType: isMulti ? "multi" : "single",
        options: visibleOptionKeys.map((canonicalKey, idx) => ({
          canonicalKey,
          displayLabel: DISPLAY_LABELS[idx] ?? canonicalKey,
          text: optionTexts[canonicalKey],
        })),
        initialSelectedOptions: normalizeMcqSelectedOptions(
          saved?.selectedOptions,
          saved?.selectedOption,
        ),
        initialMarkedForReview: saved?.markedForReview ?? false,
      };
    })
    .filter((item): item is McqSessionQuestion => item !== null);

  const timingSnapshot = buildMcqTimingSnapshot({
    startedAt: attempt.startedAt ?? new Date(),
    durationMinutes: attempt.exam.durationMinutes,
    windowEndTime: resolvedWindow?.effectiveEnd ?? attempt.exam.endTime,
  });

  if (!timingSnapshot) {
    return (
      <div className="flex h-screen items-center justify-center">
        Error: Exam timing unavailable.
      </div>
    );
  }

  return (
    <McqSessionShell
      examId={examId}
      examTitle={attempt.exam.title}
      marksPerQuestion={attempt.exam.marksPerQuestion}
      timePerQuestionMinutes={attempt.exam.timePerQuestionMinutes}
      attemptId={attempt.id}
      user={{
        name: session.user.name,
        image: session.user.image,
      }}
      timingSnapshot={timingSnapshot}
      questions={sessionQuestions}
      requireShieldIt={attempt.exam.requireShieldIt ?? true}
    />
  );
}
