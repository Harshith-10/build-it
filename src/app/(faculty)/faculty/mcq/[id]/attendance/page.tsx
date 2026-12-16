import { notFound } from "next/navigation";
import { getMcqExamById } from "@/actions/admin/mcq";
import { PageHeader } from "@/components/admin/page-header";
import { McqAttendancePanel } from "@/components/mcq/mcq-attendance-panel";
import { requireFacultyOrAdmin } from "@/lib/auth-access";

export default async function FacultyMcqAttendancePage({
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
        title={`${exam.title} - Attendance`}
        description="Mark and post student attendance for your assigned section(s)"
        backHref={`/faculty/mcq/${id}`}
      />
      <McqAttendancePanel examId={id} examTitle={exam.title} />
    </div>
  );
}
