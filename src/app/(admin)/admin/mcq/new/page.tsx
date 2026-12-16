import { PageHeader } from "@/components/admin/page-header";
import { McqExamForm } from "@/components/mcq/mcq-exam-form";
import { requireAdmin } from "@/lib/auth-access";

export default async function AdminCreateMcqPage() {
  await requireAdmin();

  return (
    <div className="flex flex-1 flex-col gap-4 min-h-0 overflow-hidden">
      <PageHeader
        title="Create MCQ Exam"
        description="Upload CSV/XLSX question bank, set Random N & marks, and assign sections with faculty"
        backHref="/admin/mcq"
      />
      <McqExamForm basePath="/admin" />
    </div>
  );
}
