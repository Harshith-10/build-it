import { notFound } from "next/navigation";
import { getFacultyAssessments } from "@/actions/faculty/assessments";
import { PageHeader } from "@/components/admin/page-header";
import { AssessmentAttendanceView } from "@/components/faculty/assessments/assessment-attendance-view";
import { requireFacultyOrAdmin } from "@/lib/auth-access";

export default async function FacultyAssessmentAttendancePage({
  params,
  searchParams,
}: {
  params: Promise<{ folderId: string; assessmentId: string }>;
  searchParams: Promise<{ groupId?: string }>;
}) {
  const session = await requireFacultyOrAdmin();
  if (session.user.role !== "faculty") {
    notFound();
  }

  const { folderId, assessmentId } = await params;
  const { groupId } = await searchParams;

  const assessments = await getFacultyAssessments();
  const assessment = assessments.find(
    (a) => a.id === assessmentId && (a.labId || "unassigned") === folderId,
  );

  if (!assessment) {
    notFound();
  }

  const validGroupId =
    groupId && assessment.assignedGroups.some((g) => g.groupId === groupId)
      ? groupId
      : undefined;

  const isCoding = assessment.assessmentType === "coding_assessment";
  const backHref =
    folderId === "unassigned" && isCoding
      ? `/faculty/assessments/${folderId}?category=coding_assessment`
      : `/faculty/assessments/${folderId}`;

  return (
    <div className="flex flex-1 flex-col gap-6 min-h-0 overflow-hidden h-full">
      <PageHeader
        title="Assessments"
        description="Schedule and manage assessments"
      />
      <AssessmentAttendanceView
        assessmentId={assessment.id}
        assessmentTitle={assessment.title}
        folderName={assessment.lab?.name || "Assessments"}
        initialGroupId={validGroupId}
        backHref={backHref}
      />
    </div>
  );
}
