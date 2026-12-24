"use client";

import type { ColumnDef } from "@tanstack/react-table";
import {
  ClipboardCheck,
  Eye,
  MoreHorizontal,
  Pencil,
  Trash2,
  Users,
} from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTableColumnHeader } from "@/components/ui/data-table-column-header";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { McqStrategyConfig, McqStrategyType } from "@/db/schema/mcq";
import { formatLocalDateTime, getLocalTimeZoneName } from "@/lib/date-time";
import { formatMcqShuffleMode } from "@/lib/mcq";

export type McqExamRow = {
  id: string;
  title: string;
  description: string | null;
  startTime: Date | string;
  endTime: Date | string;
  durationMinutes: number;
  strategyType?: McqStrategyType;
  strategyConfig?: McqStrategyConfig | null;
  questionCount: number;
  marksPerQuestion: number;
  totalMarks: number;
  poolSize: number;
  shuffleMode: string;
  attendancePosted: boolean;
  status: "upcoming" | "active" | "ended";
  createdAt: Date | string;
  canManage: boolean;
};

const statusVariant = (status: string) => {
  switch (status?.toLowerCase()) {
    case "active":
      return "default" as const;
    case "upcoming":
      return "secondary" as const;
    default:
      return "outline" as const;
  }
};

export const createMcqColumns = (
  onDelete: (id: string) => void,
  pageIndex: number,
  pageSize: number,
  basePath = "/admin",
): ColumnDef<McqExamRow>[] => [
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
      <Link
        href={`${basePath}/mcq/${row.original.id}`}
        className="font-medium hover:underline"
      >
        {row.getValue("title")}
      </Link>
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
    id: "questionsMarks",
    header: "Questions & Marks",
    cell: ({ row }) => {
      const isDiffMix = row.original.strategyType === "difficulty_mix";
      const cfg = row.original.strategyConfig;
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">
            {isDiffMix && cfg
              ? `Difficulty Mix (${cfg.easy ?? 0}E/${cfg.medium ?? 0}M/${cfg.hard ?? 0}H · ${row.original.totalMarks} Marks)`
              : `Random ${row.original.questionCount} (${row.original.totalMarks} Marks)`}
          </Badge>
          <Badge variant="secondary" className="text-[11px] font-normal">
            {formatMcqShuffleMode(row.original.shuffleMode)}
          </Badge>
        </div>
      );
    },
    enableSorting: false,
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
    enableSorting: false,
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
      return (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="h-8 w-8 p-0">
              <span className="sr-only">Open menu</span>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link href={`${basePath}/mcq/${exam.id}`}>
                <Eye className="mr-2 h-4 w-4" />
                {exam.canManage ? "View Details" : "View & Schedule"}
              </Link>
            </DropdownMenuItem>
            {exam.canManage && (
              <DropdownMenuItem asChild>
                <Link href={`${basePath}/mcq/${exam.id}/edit`}>
                  <Pencil className="mr-2 h-4 w-4" /> Edit
                </Link>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem asChild>
              <Link href={`${basePath}/mcq/${exam.id}/attendance`}>
                <ClipboardCheck className="mr-2 h-4 w-4" /> Attendance
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={`${basePath}/mcq/${exam.id}/submissions`}>
                <Users className="mr-2 h-4 w-4" /> Submissions
              </Link>
            </DropdownMenuItem>
            {exam.canManage && (
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => onDelete(exam.id)}
              >
                <Trash2 className="mr-2 h-4 w-4" /> Delete
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      );
    },
  },
];
