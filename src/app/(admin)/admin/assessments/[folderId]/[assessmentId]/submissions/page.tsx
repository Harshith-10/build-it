import { notFound } from "next/navigation";
import { getAssessment } from "@/actions/admin/assessments";
import { PageHeader } from "@/components/admin/page-header";
import { AssessmentSubmissionsView } from "@/components/assessments/assessment-submissions-view";
import { getIndividualAssignmentsFromConfig } from "@/lib/coding-parts";

export default async function AdminAssessmentSubmissionsPage({
  params,
}: {
  params: Promise<{ folderId: string; assessmentId: string }>;
}) {
  const { folderId, assessmentId } = await params;
  const assessment = await getAssessment(assessmentId);

  if (!assessment || assessment.labId !== folderId) {
    notFound();
  }

  const totalMarks =
    (assessment.gradingConfig as { totalMarks?: number } | null)?.totalMarks ??
    100;

  const assignedGroups = assessment.groups
    .filter((g) => g.group)
    .map((g) => ({
      groupId: g.group.id,
      groupName: g.group.name,
    }))
    .sort((a, b) => a.groupName.localeCompare(b.groupName));

  if (assessment.assessmentType === "external_assessment") {
    const individualCount = getIndividualAssignmentsFromConfig(
      assessment.strategyConfig,
    ).length;
    if (individualCount > 0) {
      assignedGroups.push({
        groupId: "individual",
        groupName: `Individual Students (${individualCount})`,
      });
    }
  }

  return (
    <div className="flex flex-1 flex-col gap-6 min-h-0 overflow-hidden h-full">
      <PageHeader
        title="Assessments"
        description="Schedule and manage assessments"
      />
      <AssessmentSubmissionsView
        assessmentId={assessment.id}
        assessmentTitle={assessment.title}
        totalMarks={totalMarks}
        backHref={`/admin/assessments/${folderId}`}
        backLabel={assessment.lab?.name || "Assessments"}
        assignedGroups={assignedGroups}
      />
    </div>
  );
}
