import { notFound } from "next/navigation";
import { getMcqExamById } from "@/actions/admin/mcq";
import { PageHeader } from "@/components/admin/page-header";
import { McqAttendancePanel } from "@/components/mcq/mcq-attendance-panel";
import { requireAdmin } from "@/lib/auth-access";

export default async function AdminMcqAttendancePage({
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
        title={`${exam.title} - Attendance`}
        description="Mark and post student attendance. Absent students are locked out."
        backHref={`/admin/mcq/${id}`}
      />
      <McqAttendancePanel examId={id} examTitle={exam.title} />
    </div>
  );
}
