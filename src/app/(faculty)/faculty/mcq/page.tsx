import { PageHeader } from "@/components/admin/page-header";
import { McqExamsTable } from "@/components/mcq/mcq-exams-table";
import { requireFacultyOrAdmin } from "@/lib/auth-access";

export default async function FacultyMcqPage() {
  await requireFacultyOrAdmin();

  return (
    <div className="flex flex-1 flex-col gap-6 min-h-0 overflow-hidden">
      <PageHeader
        title="MCQ Examinations"
        description="Schedule your assigned sections, mark attendance, and view student results"
      />
      <McqExamsTable basePath="/faculty" />
    </div>
  );
}
