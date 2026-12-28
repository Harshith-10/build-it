import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getStudentAssessments } from "@/actions/student/assessments";
import { PageHeader } from "@/components/admin/page-header";
import { StudentAssessmentsManager } from "@/components/student/assessments/student-assessments-manager";
import { auth } from "@/lib/auth";
import { parseAssessmentCategoryParam } from "@/lib/assessments";

export default async function StudentAssessmentsPage({
  searchParams,
}: {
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

  const [{ category }, assessments] = await Promise.all([
    searchParams,
    getStudentAssessments(),
  ]);
  const initialCategory = parseAssessmentCategoryParam(category);
  const serverNowMs = Date.now();

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:p-6 max-w-7xl mx-auto w-full">
      <PageHeader
        title="My Assessments"
        description="Take scheduled lab, coding, and external assessments with proctored exam security."
      />
      <StudentAssessmentsManager
        assessments={assessments}
        serverNowMs={serverNowMs}
        initialCategory={initialCategory}
      />
    </div>
  );
}
