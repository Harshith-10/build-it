"use client";

import { ListChecks, Loader2 } from "lucide-react";
import { Suspense, useEffect, useState } from "react";
import { deleteMcqExam, getMcqExams } from "@/actions/admin/mcq";
import { AdminEntityTable } from "@/components/admin/admin-entity-table";
import type { EntityTableConfig } from "@/hooks/use-entity-table-vm";
import { createMcqColumns, type McqExamRow } from "./mcq-columns";

const mcqExamsConfig: EntityTableConfig<McqExamRow> = {
  entityName: "MCQ Exam",
  searchKey: "title",
  searchPlaceholder: "Search MCQ exams...",
  deleteDescription:
    "This will permanently delete this MCQ exam, its uploaded questions, attendance, and all student attempts.",
  fetchFn: async (params) => {
    const result = await getMcqExams(params);
    return { data: result.exams as McqExamRow[], total: result.total };
  },
  deleteFn: deleteMcqExam,
};

function McqExamsTableInner({ basePath }: { basePath: "/admin" | "/faculty" }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <AdminEntityTable
      config={mcqExamsConfig}
      createColumns={(onDelete, page, pageSize) =>
        createMcqColumns(onDelete, page, pageSize, basePath)
      }
      emptyState={
        <div className="flex flex-col items-center gap-2">
          <ListChecks className="h-8 w-8 text-muted-foreground" />
          <p className="text-muted-foreground">No MCQ exams yet</p>
          <p className="text-sm text-muted-foreground">
            {basePath === "/admin"
              ? "Create your first MCQ exam to get started"
              : "No MCQ exams have been assigned to your sections yet"}
          </p>
        </div>
      }
    />
  );
}

export function McqExamsTable({
  basePath = "/admin",
}: {
  basePath?: "/admin" | "/faculty";
}) {
  return (
    <Suspense fallback={<div>Loading MCQ exams...</div>}>
      <McqExamsTableInner basePath={basePath} />
    </Suspense>
  );
}
