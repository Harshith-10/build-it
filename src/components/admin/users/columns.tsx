"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { Copy, LogOut, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTableColumnHeader } from "@/components/ui/data-table-column-header";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type User = {
  id: string;
  name: string;
  email: string;
  username?: string | null;
  displayUsername?: string | null;
  role: string | null;
  branch: string | null;
  gender: string | null;
  semester: string | null;
  section: string | null;
  dob: Date | string | null;
  regulation: string | null;
  facultyPermissions?: {
    problems: {
      create: boolean;
      read: boolean;
      update: boolean;
      delete: boolean;
    };
    collections: {
      create: boolean;
      read: boolean;
      update: boolean;
      delete: boolean;
    };
    exams: { create: boolean; read: boolean; update: boolean; delete: boolean };
    labs: { create: boolean; read: boolean; update: boolean; delete: boolean };
  } | null;
  hasActiveSession?: boolean;
  createdAt: Date | string;
};

const roleVariant = (role: string | null) => {
  switch (role?.toLowerCase()) {
    case "admin":
      return "outline" as const;
    case "faculty":
      return "outline" as const;
    default:
      return "outline" as const;
  }
};

export const createColumns = (
  onDelete: (id: string) => void,

  onEdit: ((user: User) => void) | undefined,
  pageIndex: number,
  pageSize: number,
  onResetSession?: (user: User) => void,
): ColumnDef<User>[] => [
  {
    id: "serialNumber",
    header: "#",
    cell: ({ row }) => (pageIndex - 1) * pageSize + row.index + 1,
    enableSorting: false,
    enableHiding: false,
    size: 50,
  },
  {
    accessorKey: "name",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Name" />
    ),
    cell: ({ row }) => (
      <div className="font-medium">{row.getValue("name")}</div>
    ),
    enableSorting: true,
  },
  {
    accessorKey: "email",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Email" />
    ),
    cell: ({ row }) => (
      <span className="text-muted-foreground">{row.getValue("email")}</span>
    ),
    enableSorting: true,
  },
  {
    accessorKey: "role",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Role" />
    ),
    cell: ({ row }) => {
      const role = row.getValue("role") as string | null;
      return (
        <Badge variant={roleVariant(role)} className="capitalize">
          {role || "student"}
        </Badge>
      );
    },
    filterFn: (row, id, value) => {
      return value.includes(row.getValue(id));
    },
    enableSorting: true,
  },
  {
    accessorKey: "branch",
    header: "Branch",
    cell: ({ row }) => (
      <span className="text-muted-foreground">
        {row.getValue("branch") || "—"}
      </span>
    ),
    enableSorting: false,
  },
  {
    accessorKey: "hasActiveSession",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Session" />
    ),
    cell: ({ row }) => {
      const active = Boolean(row.original.hasActiveSession);
      return active ? (
        <Badge
          variant="outline"
          className="bg-green-500/10 text-green-700 dark:text-green-400 border-green-300 dark:border-green-800"
        >
          Active
        </Badge>
      ) : (
        <span className="text-xs text-muted-foreground">Offline</span>
      );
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
          {date.toLocaleDateString("en-US", {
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
      const user = row.original;
      return (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="h-8 w-8 p-0">
              <span className="sr-only">Open menu</span>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onClick={() => {
                navigator.clipboard.writeText(user.id);
                toast.success("User ID copied");
              }}
            >
              <Copy className="w-4 h-4 mr-2" />
              Copy ID
            </DropdownMenuItem>
            {onEdit && (
              <DropdownMenuItem onClick={() => onEdit(user)}>
                <Pencil className="w-4 h-4 mr-2" />
                Edit
              </DropdownMenuItem>
            )}
            {onResetSession && (
              <DropdownMenuItem onClick={() => onResetSession(user)}>
                <LogOut className="w-4 h-4 mr-2" />
                Reset Session
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onClick={() => onDelete(user.id)}
            >
              <Trash2 className="w-4 h-4 mr-2" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      );
    },
  },
];
