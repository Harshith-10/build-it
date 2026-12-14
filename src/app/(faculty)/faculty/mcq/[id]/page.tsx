import { notFound } from "next/navigation";
import { getMcqExamById } from "@/actions/admin/mcq";
import { McqExamDetailsView } from "@/components/mcq/mcq-exam-details-view";
import { requireFacultyOrAdmin } from "@/lib/auth-access";

export default async function FacultyMcqDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireFacultyOrAdmin();
  const { id } = await params;
  const exam = await getMcqExamById(id);

  if (!exam) notFound();

  return <McqExamDetailsView exam={exam} basePath="/faculty" />;
}
