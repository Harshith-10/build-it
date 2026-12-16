import { notFound } from "next/navigation";
import { getMcqExamById } from "@/actions/admin/mcq";
import { PageHeader } from "@/components/admin/page-header";
import { McqSubmissionsView } from "@/components/mcq/mcq-submissions-view";
import { requireFacultyOrAdmin } from "@/lib/auth-access";

export default async function FacultyMcqSubmissionsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireFacultyOrAdmin();
  const { id } = await params;
  const exam = await getMcqExamById(id);

  if (!exam) notFound();

  return (
    <div className="flex flex-1 flex-col gap-4 min-h-0 overflow-hidden">
      <PageHeader
        title={`${exam.title} - Submissions`}
        description="View student scores and export Excel results for your assigned section(s)"
        backHref={`/faculty/mcq/${id}`}
      />
      <McqSubmissionsView examId={id} />
    </div>
  );
}
