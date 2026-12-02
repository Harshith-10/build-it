import { PageHeader } from "@/components/admin/page-header";
import { FacultyAssessmentsManager } from "@/components/faculty/assessments/faculty-assessments-manager";
import { requireFacultyOrAdmin } from "@/lib/auth-access";

export default async function FacultyAssessmentsPage() {
  const session = await requireFacultyOrAdmin();
  const isFaculty = session.user.role === "faculty";

  return (
    <div className="flex flex-1 flex-col gap-6 min-h-0 overflow-hidden h-full">
      <PageHeader
        title="Assessments"
        description="Schedule and manage assessments"
      />
      <FacultyAssessmentsManager canManageAttendance={isFaculty} />
    </div>
  );
}
