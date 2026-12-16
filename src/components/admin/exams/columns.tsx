"use client";

import type { ColumnDef } from "@tanstack/react-table";
import {
  ClipboardCheck,
  Eye,
  FileSpreadsheet,
  FileText,
  MoreHorizontal,
  Pencil,
  Trash2,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { exportExamRankingsToExcel, getExamCdcReportData } from "@/actions/admin/exams";
import { exportExamCdcReportPDF } from "@/lib/export-exam-cdc-pdf";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTableColumnHeader } from "@/components/ui/data-table-column-header";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatLocalDateTime, getLocalTimeZoneName } from "@/lib/date-time";

export type Exam = {
  id: string;
  ownerId: string | null;
  title: string;
  startTime: Date | string;
  strategyType: string;
  status: string;
  createdAt: Date | string;
  canManage?: boolean;
  isModerator?: boolean;
};

const statusVariant = (status: string) => {
  switch (status?.toLowerCase()) {
    case "active":
      return "default" as const;
    case "upcoming":
      return "secondary" as const;
    case "completed":
      return "outline" as const;
    default:
      return "outline" as const;
  }
};

export const createColumns = (
  onDelete: (id: string) => void,
  pageIndex: number,
  pageSize: number,
  basePath = "/admin",
): ColumnDef<Exam>[] => [
  {
    id: "serialNumber",
    header: "#",
    cell: ({ row }) => (pageIndex - 1) * pageSize + row.index + 1,
    enableSorting: false,
    enableHiding: false,
    size: 50,
  },
  {
    accessorKey: "title",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Title" />
    ),
    cell: ({ row }) => (
      <div className="font-medium">{row.getValue("title")}</div>
    ),
    enableSorting: true,
  },
  {
    accessorKey: "startTime",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Start Time" />
    ),
    cell: ({ row }) => {
      const date = new Date(row.getValue("startTime") as string);
      const localTzName = getLocalTimeZoneName(date);
      return (
        <span className="text-muted-foreground">
          {formatLocalDateTime(date, {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "numeric",
          })}
          {localTzName ? ` ${localTzName}` : ""}
        </span>
      );
    },
    enableSorting: true,
  },
  {
    accessorKey: "strategyType",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Strategy" />
    ),
    cell: ({ row }) => {
      const strategy = row.getValue("strategyType") as string;
      return (
        <Badge variant="outline" className="capitalize">
          {strategy.replace("_", " ")}
        </Badge>
      );
    },
    enableSorting: true,
  },
  {
    accessorKey: "status",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Status" />
    ),
    cell: ({ row }) => {
      const status = row.getValue("status") as string;
      return (
        <Badge variant={statusVariant(status)} className="capitalize">
          {status}
        </Badge>
      );
    },
    filterFn: (row, id, value) => {
      return value.includes(row.getValue(id));
    },
    enableSorting: true,
  },
  {
    accessorKey: "createdAt",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Created" />
    ),
    cell: ({ row }) => {
      const date = new Date(row.getValue("createdAt") as string);
      return (
        <span className="text-muted-foreground">
          {formatLocalDateTime(date, {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
        </span>
      );
    },
    enableSorting: true,
  },
  {
    id: "actions",
    enableHiding: false,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Actions" />
    ),
    cell: ({ row }) => {
      const exam = row.original;
      const canManage = exam.canManage ?? true;
      const router = useRouter();

      const handleGetResults = async () => {
        const toastId = toast.loading("Generating rankings Excel...");
        try {
          const res = await exportExamRankingsToExcel(exam.id);
          if (!res.success || !res.base64) {
            toast.error(res.error || "Failed to generate results", { id: toastId });
            return;
          }

          const byteCharacters = atob(res.base64);
          const byteNumbers = new Array(byteCharacters.length);
          for (let i = 0; i < byteCharacters.length; i++) {
            byteNumbers[i] = byteCharacters.charCodeAt(i);
          }
          const byteArray = new Uint8Array(byteNumbers);
          const blob = new Blob([byteArray], {
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          });

          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = res.filename || "Exam_Rankings.xlsx";
          link.click();
          URL.revokeObjectURL(url);
          toast.success("Exam results downloaded successfully!", { id: toastId });
        } catch (error) {
          console.error("Failed to download results", error);
          toast.error("Failed to download results", { id: toastId });
        }
      };

      const handleDownloadCdcReport = async () => {
        const toastId = toast.loading("Generating CDC Report PDF...");
        try {
          const res = await getExamCdcReportData(exam.id);
          if (!res.success || !res.data) {
            toast.error(res.error || "Failed to generate report", { id: toastId });
            return;
          }
          await exportExamCdcReportPDF(res.data);
          toast.success("CDC Report PDF downloaded!", { id: toastId });
        } catch (error) {
          console.error("Failed to generate CDC report PDF", error);
          const msg = error instanceof Error ? error.message : "Failed to generate CDC report PDF";
          toast.error(msg, { id: toastId });
        }
      };

      return (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="h-8 w-8 p-0">
              <span className="sr-only">Open menu</span>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {basePath === "/faculty" && (
              <DropdownMenuItem asChild>
                <Link href={`${basePath}/exams/${exam.id}`}>
                  <Eye className="w-4 h-4 mr-2" />
                  View Details
                </Link>
              </DropdownMenuItem>
            )}
            {basePath === "/faculty" && (
              <DropdownMenuItem
                onClick={() =>
                  router.push(`${basePath}/exams/${exam.id}/attendance`)
                }
              >
                <ClipboardCheck className="w-4 h-4 mr-2" />
                Attendance
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onClick={() =>
                router.push(`${basePath}/exams/${exam.id}/submissions`)
              }
            >
              <Users className="w-4 h-4 mr-2" />
              View Submissions
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                if (basePath === "/admin") {
                  router.push(`${basePath}/exams/${exam.id}/report`);
                } else {
                  handleDownloadCdcReport();
                }
              }}
            >
              <FileText className="w-4 h-4 mr-2" />
              View Report
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleGetResults}>
              <FileSpreadsheet className="w-4 h-4 mr-2" />
              Get Results
            </DropdownMenuItem>

            {canManage && (
              <>
                <DropdownMenuItem asChild>
                  <Link href={`${basePath}/exams/${exam.id}/edit`}>
                    <Pencil className="w-4 h-4 mr-2" />
                    Edit
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => onDelete(exam.id)}
                >
                  <Trash2 className="w-4 h-4 mr-2" />
                  Delete
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      );
    },
  },
];
