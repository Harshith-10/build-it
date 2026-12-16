import { notFound } from "next/navigation";
import { getFacultyAssessments } from "@/actions/faculty/assessments";
import { PageHeader } from "@/components/admin/page-header";
import { AssessmentSubmissionsView } from "@/components/assessments/assessment-submissions-view";
import { requireFacultyOrAdmin } from "@/lib/auth-access";

export default async function FacultyAssessmentSubmissionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ folderId: string; assessmentId: string }>;
  searchParams: Promise<{ groupId?: string }>;
}) {
  await requireFacultyOrAdmin();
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
      <AssessmentSubmissionsView
        assessmentId={assessment.id}
        assessmentTitle={assessment.title}
        totalMarks={assessment.totalMarks}
        backHref={backHref}
        backLabel={assessment.lab?.name || "Assessments"}
        assignedGroups={assessment.assignedGroups.map((g) => ({
          groupId: g.groupId,
          groupName: g.groupName,
        }))}
        initialGroupId={validGroupId}
      />
    </div>
  );
}
