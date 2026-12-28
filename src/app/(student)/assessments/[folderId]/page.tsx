import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getStudentAssessments } from "@/actions/student/assessments";
import { PageHeader } from "@/components/admin/page-header";
import { StudentAssessmentsManager } from "@/components/student/assessments/student-assessments-manager";
import { db } from "@/db";
import { labs } from "@/db/schema/labs";
import { auth } from "@/lib/auth";
import {
  type AssessmentCategory,
  getCategoryFromFolderBranch,
  parseAssessmentCategoryParam,
} from "@/lib/assessments";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function StudentAssessmentFolderPage({
  params,
  searchParams,
}: {
  params: Promise<{ folderId: string }>;
  searchParams: Promise<{ category?: string }>;
}) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    redirect("/auth/sign-in");
  }

  if (session.user.role !== "student") {
    redirect("/redirect");
  }

  const [{ folderId }, { category }, assessments] = await Promise.all([
    params,
    searchParams,
    getStudentAssessments(),
  ]);

  const matching = assessments.filter(
    (a) => (a.lab?.id || "general") === folderId,
  );

  let labMeta: {
    id: string;
    name: string;
    code: string | null;
    semester: number;
    description: string | null;
    branch: string | null;
  } | null = null;

  if (folderId !== "general") {
    if (!UUID_RE.test(folderId)) {
      notFound();
    }
    const lab = await db.query.labs.findFirst({
      where: eq(labs.id, folderId),
      columns: {
        id: true,
        name: true,
        code: true,
        semester: true,
        description: true,
        branch: true,
      },
    });
    if (!lab && matching.length === 0) {
      notFound();
    }
    labMeta = lab ?? null;
  }

  const initialCategory: AssessmentCategory =
    matching[0]?.assessmentType ??
    (labMeta
      ? getCategoryFromFolderBranch(labMeta.branch)
      : parseAssessmentCategoryParam(category));

  const pageTitle =
    labMeta?.name ||
    matching[0]?.lab?.name ||
    (initialCategory === "lab_assessment"
      ? "General Lab Assessments"
      : "General");

  const descriptionParts = labMeta
    ? [
        labMeta.code,
        labMeta.semester &&
        labMeta.branch !== "CODING" &&
        labMeta.branch !== "EXTERNAL"
          ? `Semester ${labMeta.semester}`
          : null,
        labMeta.description,
      ].filter(Boolean)
    : [];
  const pageDescription =
    descriptionParts.length > 0
      ? descriptionParts.join(" • ")
      : "Take scheduled lab, coding, and external assessments with proctored exam security.";

  const serverNowMs = Date.now();

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:p-6 max-w-7xl mx-auto w-full">
      <PageHeader title={pageTitle} description={pageDescription} />
      <StudentAssessmentsManager
        assessments={assessments}
        serverNowMs={serverNowMs}
        initialCategory={initialCategory}
        folderId={folderId}
      />
    </div>
  );
}
