import { Plus } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/admin/page-header";
import { McqExamsTable } from "@/components/mcq/mcq-exams-table";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth-access";

export default async function AdminMcqPage() {
  await requireAdmin();

  return (
    <div className="flex flex-1 flex-col gap-6 min-h-0 overflow-hidden">
      <PageHeader
        title="MCQ Examinations"
        description="Create MCQ exams, upload question banks, and assign faculty to sections"
        actions={
          <Link href="/admin/mcq/new">
            <Button>
              <Plus className="mr-2 h-4 w-4" /> Create MCQ Exam
            </Button>
          </Link>
        }
      />
      <McqExamsTable basePath="/admin" />
    </div>
  );
}
