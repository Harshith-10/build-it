import { notFound } from "next/navigation";
import { getAssessmentFolder } from "@/actions/admin/assessments";
import { getFacultyAssessments } from "@/actions/faculty/assessments";
import { PageHeader } from "@/components/admin/page-header";
import { FacultyAssessmentsManager } from "@/components/faculty/assessments/faculty-assessments-manager";
import {
  type AssessmentCategory,
  getCategoryFromFolderBranch,
  parseAssessmentCategoryParam,
} from "@/lib/assessments";
import { requireFacultyOrAdmin } from "@/lib/auth-access";

export default async function FacultyAssessmentFolderPage({
  params,
  searchParams,
}: {
  params: Promise<{ folderId: string }>;
  searchParams: Promise<{ category?: string }>;
}) {
  const session = await requireFacultyOrAdmin();
  const isFaculty = session.user.role === "faculty";
  const { folderId } = await params;
  const { category } = await searchParams;

  let initialCategory: AssessmentCategory =
    parseAssessmentCategoryParam(category);
  let pageTitle =
    initialCategory === "lab_assessment"
      ? "General Lab Assessments"
      : "General";
  let pageDescription = "Schedule and manage assessments";

  if (folderId !== "unassigned") {
    const folder = await getAssessmentFolder(folderId);
    if (!folder) {
      notFound();
    }
    initialCategory = getCategoryFromFolderBranch(folder.branch);
    pageTitle = folder.name;
    const descriptionParts = [
      folder.code,
      folder.semester &&
      folder.branch !== "CODING" &&
      folder.branch !== "EXTERNAL"
        ? `Semester ${folder.semester}`
        : null,
      folder.description,
    ].filter(Boolean);
    if (descriptionParts.length > 0) {
      pageDescription = descriptionParts.join(" • ");
    }
  }

  const assessments = await getFacultyAssessments();

  return (
    <div className="flex flex-1 flex-col gap-6 min-h-0 overflow-hidden h-full">
      <PageHeader title={pageTitle} description={pageDescription} />
      <FacultyAssessmentsManager
        canManageAttendance={isFaculty}
        folderId={folderId}
        initialCategory={initialCategory}
        initialAssessments={assessments}
      />
    </div>
  );
}
