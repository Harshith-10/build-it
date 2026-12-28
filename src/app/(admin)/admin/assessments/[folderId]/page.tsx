import { notFound } from "next/navigation";
import {
  getAssessmentFolder,
  getAvailableLabs,
  getCodingFolders,
  getExternalFolders,
} from "@/actions/admin/assessments";
import { AssessmentsManager } from "@/components/admin/assessments/assessments-manager";
import { PageHeader } from "@/components/admin/page-header";
import { getCategoryFromFolderBranch } from "@/lib/assessments";

export default async function AdminAssessmentFolderPage({
  params,
}: {
  params: Promise<{ folderId: string }>;
}) {
  const { folderId } = await params;
  const folder = await getAssessmentFolder(folderId);

  if (!folder) {
    notFound();
  }

  const [labs, codingFolders, externalFolders] = await Promise.all([
    getAvailableLabs(),
    getCodingFolders(),
    getExternalFolders(),
  ]);

  const initialCategory = getCategoryFromFolderBranch(folder.branch);

  const descriptionParts = [
    folder.code,
    folder.semester &&
    folder.branch !== "CODING" &&
    folder.branch !== "EXTERNAL"
      ? `Semester ${folder.semester}`
      : null,
    folder.description,
  ].filter(Boolean);

  return (
    <div className="flex flex-1 flex-col gap-6 min-h-0 overflow-hidden h-full">
      <PageHeader
        title={folder.name}
        description={
          descriptionParts.length > 0
            ? descriptionParts.join(" • ")
            : "Schedule and manage assessments"
        }
      />
      <AssessmentsManager
        isAdmin={true}
        folderId={folder.id}
        initialCategory={initialCategory}
        initialFolder={folder}
        initialLabs={labs}
        initialCodingFolders={codingFolders}
        initialExternalFolders={externalFolders}
      />
    </div>
  );
}
