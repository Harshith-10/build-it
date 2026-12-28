import {
  getAvailableLabs,
  getCodingFolders,
  getExternalFolders,
} from "@/actions/admin/assessments";
import { AssessmentsManager } from "@/components/admin/assessments/assessments-manager";
import { PageHeader } from "@/components/admin/page-header";
import { parseAssessmentCategoryParam } from "@/lib/assessments";

export default async function AdminAssessmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const [{ category }, labs, codingFolders, externalFolders] =
    await Promise.all([
      searchParams,
      getAvailableLabs(),
      getCodingFolders(),
      getExternalFolders(),
    ]);
  const initialCategory = parseAssessmentCategoryParam(category);

  return (
    <div className="flex flex-1 flex-col gap-6 min-h-0 overflow-hidden h-full">
      <PageHeader
        title="Assessments"
        description="Schedule and manage assessments"
      />
      <AssessmentsManager
        isAdmin={true}
        initialCategory={initialCategory}
        initialLabs={labs}
        initialCodingFolders={codingFolders}
        initialExternalFolders={externalFolders}
      />
    </div>
  );
}
