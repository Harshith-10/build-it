import { getFacultyAssessments } from "@/actions/faculty/assessments";
import { PageHeader } from "@/components/admin/page-header";
import { FacultyAssessmentsManager } from "@/components/faculty/assessments/faculty-assessments-manager";
import { parseAssessmentCategoryParam } from "@/lib/assessments";
import { requireFacultyOrAdmin } from "@/lib/auth-access";

export default async function FacultyAssessmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const session = await requireFacultyOrAdmin();
  const isFaculty = session.user.role === "faculty";
  const [{ category }, assessments] = await Promise.all([
    searchParams,
    getFacultyAssessments(),
  ]);
  const initialCategory = parseAssessmentCategoryParam(category);

  return (
    <div className="flex flex-1 flex-col gap-6 min-h-0 overflow-hidden h-full">
      <PageHeader
        title="Assessments"
        description="Schedule and manage assessments"
      />
      <FacultyAssessmentsManager
        canManageAttendance={isFaculty}
        initialCategory={initialCategory}
        initialAssessments={assessments}
      />
    </div>
  );
}
