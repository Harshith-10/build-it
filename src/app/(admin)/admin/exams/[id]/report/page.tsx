import { notFound } from "next/navigation";
import { getAvailableExamSections, getExam } from "@/actions/admin/exams";
import { ExamReportPanel } from "@/components/admin/exams/exam-report-panel";
import { PageHeader } from "@/components/admin/page-header";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function AdminExamReportPage({ params }: PageProps) {
  const { id } = await params;
  const [exam, initialSections] = await Promise.all([
    getExam(id),
    getAvailableExamSections(id),
  ]);

  if (!exam) {
    notFound();
  }

  return (
    <div className="flex flex-1 flex-col gap-6 min-h-0 overflow-hidden">
      <PageHeader
        title={`${exam.title} - Official Report`}
        description="Select a section, customize the report name, and download in PDF, Excel, CSV, or Word"
      />
      <ExamReportPanel
        examId={id}
        initialTitle={exam.title}
        initialSections={initialSections}
        backHref="/admin/exams"
      />
    </div>
  );
}
