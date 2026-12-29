import { notFound } from "next/navigation";
import { getMcqExamById } from "@/actions/admin/mcq";
import { PageHeader } from "@/components/admin/page-header";
import { McqExamForm } from "@/components/mcq/mcq-exam-form";
import { requireAdmin } from "@/lib/auth-access";
import type { McqShuffleMode } from "@/lib/mcq";

export default async function AdminEditMcqPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const exam = await getMcqExamById(id);

  if (!exam) notFound();

  return (
    <div className="flex flex-1 flex-col gap-4 min-h-0 overflow-hidden">
      <PageHeader
        title={`Edit: ${exam.title}`}
        description="Update MCQ examination configuration, questions, and assignments"
        backHref={`/admin/mcq/${id}`}
      />
      <McqExamForm
        basePath="/admin"
        initialData={{
          id: exam.id,
          title: exam.title,
          description: exam.description,
          startTime: exam.startTime,
          endTime: exam.endTime,
          durationMinutes: exam.durationMinutes,
          timePerQuestionMinutes: exam.timePerQuestionMinutes,
          strategyType: exam.strategyType,
          strategyConfig: exam.strategyConfig,
          questionCount: exam.questionCount,
          marksPerQuestion: exam.marksPerQuestion,
          shuffleMode: exam.shuffleMode as McqShuffleMode,
          requireShieldIt: exam.requireShieldIt,
          hasAttempts: exam.hasAttempts,
          questions: exam.questions,
          groups: exam.groups,
        }}
      />
    </div>
  );
}
