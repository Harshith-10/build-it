"use client";

import {
  type ColumnDef,
  type ColumnFiltersState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
  type VisibilityState,
} from "@tanstack/react-table";
import {
  ChevronDown,
  Code2,
  Eye,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  Folder,
  Globe,
  GraduationCap,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import {
  createCodingFolder,
  createExternalFolder,
  deleteAssessment,
  deleteCodingFolder,
  deleteExternalFolder,
  getAssessments,
  getAssessmentsSummary,
  getAvailableCollections,
  getAvailableFaculty,
  getAvailableGroups,
  getAvailableLabs,
  getAvailableStudents,
  getCodingFolders,
  getExternalAssessmentExcelReport,
  getExternalAssessmentViewReport,
  getExternalFolders,
  type UpsertAssessmentInput,
  updateCodingFolder,
  updateExternalFolder,
  upsertAssessment,
} from "@/actions/admin/assessments";
import { createLab } from "@/actions/admin/labs";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DataTableColumnHeader } from "@/components/ui/data-table-column-header";
import { DataTablePagination } from "@/components/ui/data-table-pagination";
import { DataTableViewOptions } from "@/components/ui/data-table-view-options";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import type { AssessmentCategory } from "@/lib/assessments";
import {
  type CodingAssessmentPart,
  type ExternalIndividualAssignment,
  computeDifficultyMixTotalMarks,
  computeExamTotalMarksFromParts,
  getIndividualAssignmentsFromConfig,
  getMultiPartStrategyParts,
  roundMarks,
  validateCodingAssessmentParts,
} from "@/lib/coding-parts";
import { formatLocalDateTime, getLocalTimeZoneName } from "@/lib/date-time";
import { exportExternalAssessmentReportPDF } from "@/lib/export-exam-cdc-pdf";
import {
  CodingPartsBuilder,
  createDefaultCodingPart,
} from "./coding-parts-builder";

const CUSTOM_FOLDER_META: Record<
  "coding_assessment" | "external_assessment",
  {
    label: string;
    shortLabel: string;
    singularAssessmentLabel: string;
    folderTypeLabel: string;
    placeholderName: string;
    placeholderDesc: string;
    emptyDescription: string;
    badgeBgClass: string;
    iconTextClass: string;
    queryString: string;
  }
> = {
  coding_assessment: {
    label: "Coding Assessments",
    shortLabel: "Coding",
    singularAssessmentLabel: "Coding Assessment",
    folderTypeLabel: "Coding Folder",
    placeholderName: "e.g. Level 1 or Basic Algorithms",
    placeholderDesc: "Optional description of this level or track...",
    emptyDescription:
      "Create a folder (e.g. Level 1, Level 2) and assign faculty to student sections.",
    badgeBgClass: "bg-cyan-500/10 text-cyan-600 dark:text-cyan-400",
    iconTextClass: "text-cyan-500",
    queryString: "?category=coding_assessment",
  },
  external_assessment: {
    label: "External Assessments",
    shortLabel: "External",
    singularAssessmentLabel: "External Assessment",
    folderTypeLabel: "External Folder",
    placeholderName: "e.g. External Practical 1 or Sem End Exam",
    placeholderDesc: "Optional description of this external assessment track...",
    emptyDescription:
      "Create a folder to organize external assessments and assign faculty to student sections.",
    badgeBgClass: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    iconTextClass: "text-amber-500",
    queryString: "?category=external_assessment",
  },
};

type AssessmentItem = Awaited<ReturnType<typeof getAssessments>>[number];
type SummaryData = Awaited<ReturnType<typeof getAssessmentsSummary>>;

export type AdminAssessmentTableRow = {
  id: string;
  title: string;
  description?: string | null;
  assessmentType: string;
  strategyType: string;
  startTime: Date | string | null;
  endTime: Date | string | null;
  status: "Active" | "Upcoming" | "Ended" | "Not Scheduled";
  createdAt: Date | string;
  raw: AssessmentItem;
};

function formatStartTimeDisplay(value: Date | string | null | undefined) {
  if (!value) return "Not scheduled";
  const date = new Date(value);
  if (isNaN(date.getTime())) return "Not scheduled";
  const zone = getLocalTimeZoneName(date);
  const formatted = formatLocalDateTime(date, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "numeric",
  });
  return zone ? `${formatted} ${zone}` : formatted;
}

function formatCreatedDateDisplay(value: Date | string | null | undefined) {
  if (!value) return "-";
  const date = new Date(value);
  if (isNaN(date.getTime())) return "-";
  return formatLocalDateTime(date, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function toDatetimeLocalString(date?: Date | string | null) {
  if (!date) return "";
  const d = new Date(date);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => n.toString().padStart(2, "0");
  const year = d.getFullYear();
  const month = pad(d.getMonth() + 1);
  const day = pad(d.getDate());
  const hours = pad(d.getHours());
  const minutes = pad(d.getMinutes());
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

function renderStatusBadge(status: string) {
  switch (status) {
    case "Active":
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#6366f1] text-white shadow-sm">
          Active
        </span>
      );
    case "Upcoming":
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-500/15 text-blue-400 border border-blue-500/30">
          Upcoming
        </span>
      );
    case "Ended":
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-zinc-800 text-zinc-300 border border-zinc-700/50">
          Ended
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-muted text-muted-foreground border">
          Not Scheduled
        </span>
      );
  }
}

export interface AssessmentFolderMeta {
  id: string;
  name: string;
  code?: string | null;
  semester?: number | null;
  description?: string | null;
  branch?: string | null;
}

export function AssessmentsManager({
  isAdmin = true,
  folderId,
  initialCategory = "lab_assessment",
  initialFolder = null,
  initialLabs,
  initialCodingFolders,
  initialExternalFolders,
}: {
  isAdmin?: boolean;
  folderId?: string;
  initialCategory?: AssessmentCategory;
  initialFolder?: AssessmentFolderMeta | null;
  initialLabs?: any[];
  initialCodingFolders?: any[];
  initialExternalFolders?: any[];
}) {
  const router = useRouter();
  const hasInitialFolders =
    initialLabs !== undefined &&
    initialCodingFolders !== undefined &&
    initialExternalFolders !== undefined;
  const [selectedCategory, setSelectedCategory] =
    useState<AssessmentCategory>(initialCategory);
  const [selectedLab, setSelectedLab] = useState<any | null>(
    initialCategory === "lab_assessment" ? initialFolder : null,
  );
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [assessments, setAssessments] = useState<AssessmentItem[]>([]);
  const [loadingSummary, setLoadingSummary] = useState(true);
  const [loadingFolders, setLoadingFolders] = useState(!hasInitialFolders);
  const [hasLoadedFolders, setHasLoadedFolders] = useState(hasInitialFolders);
  const [loadingList, setLoadingList] = useState(Boolean(folderId));
  const [labSearchQuery, setLabSearchQuery] = useState("");

  // Custom folder state (Coding & External assessments)
  const [selectedCustomFolder, setSelectedCustomFolder] = useState<any | null>(
    initialCategory !== "lab_assessment" ? initialFolder : null,
  );
  const [availableCodingFolders, setAvailableCodingFolders] = useState<any[]>(
    initialCodingFolders ?? [],
  );
  const [availableExternalFolders, setAvailableExternalFolders] = useState<
    any[]
  >(initialExternalFolders ?? []);
  const [customFolderSearchQuery, setCustomFolderSearchQuery] = useState("");
  const [createCustomFolderOpen, setCreateCustomFolderOpen] = useState(false);
  const [editingCustomFolder, setEditingCustomFolder] = useState<any | null>(
    null,
  );
  const [deleteFolderTargetId, setDeleteFolderTargetId] = useState<
    string | null
  >(null);

  // TanStack Table State
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const [globalFilter, setGlobalFilter] = useState("");

  // Dialog states
  const [formOpen, setFormOpen] = useState(false);
  const [createLabOpen, setCreateLabOpen] = useState(false);
  const [editingAssessment, setEditingAssessment] =
    useState<AssessmentItem | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  // Lookups
  const [availableLabs, setAvailableLabs] = useState<any[]>(initialLabs ?? []);
  const [availableCollections, setAvailableCollections] = useState<any[]>([]);
  const [availableGroups, setAvailableGroups] = useState<any[]>([]);
  const [availableFaculty, setAvailableFaculty] = useState<any[]>([]);
  const [availableStudents, setAvailableStudents] = useState<any[]>([]);

  useEffect(() => {
    setSelectedCategory(initialCategory);
  }, [initialCategory]);

  useEffect(() => {
    loadSummary();
    if (!hasInitialFolders) {
      loadFolders();
    }
    loadDialogLookups();
  }, []);

  useEffect(() => {
    if (!folderId) {
      setSelectedLab(null);
      setSelectedCustomFolder(null);
      setAssessments([]);
      return;
    }

    if (initialCategory !== "lab_assessment") {
      setSelectedLab(null);
      setSelectedCustomFolder((prev: any) => prev ?? initialFolder);
      loadAssessmentsList(initialCategory, folderId);
    } else {
      setSelectedCustomFolder(null);
      setSelectedLab((prev: any) => prev ?? initialFolder);
      loadAssessmentsList("lab_assessment", folderId);
    }
  }, [folderId, initialCategory, initialFolder]);

  async function loadSummary() {
    try {
      setLoadingSummary(true);
      const data = await getAssessmentsSummary();
      setSummary(data);
    } catch (err) {
      console.error(err);
      toast.error("Failed to load assessments summary");
    } finally {
      setLoadingSummary(false);
    }
  }

  async function loadFolders() {
    try {
      setLoadingFolders(true);
      const [labs, codingFolders, externalFolders] = await Promise.all([
        getAvailableLabs(),
        getCodingFolders(),
        getExternalFolders(),
      ]);
      setAvailableLabs(labs);
      setAvailableCodingFolders(codingFolders);
      setAvailableExternalFolders(externalFolders);
      setHasLoadedFolders(true);

      if (folderId) {
        if (initialCategory === "coding_assessment") {
          const match = codingFolders.find((f) => f.id === folderId);
          if (match) setSelectedCustomFolder(match);
        } else if (initialCategory === "external_assessment") {
          const match = externalFolders.find((f) => f.id === folderId);
          if (match) setSelectedCustomFolder(match);
        } else {
          const match = labs.find((l) => l.id === folderId);
          if (match) setSelectedLab(match);
        }
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to load assessment folders");
    } finally {
      setLoadingFolders(false);
    }
  }

  async function loadDialogLookups() {
    try {
      const [collections, groups, faculty, students] = await Promise.all([
        getAvailableCollections(),
        getAvailableGroups(),
        getAvailableFaculty(),
        getAvailableStudents(),
      ]);
      setAvailableCollections(collections);
      setAvailableGroups(groups);
      setAvailableFaculty(faculty);
      setAvailableStudents(students);
    } catch (err) {
      console.error(err);
    }
  }

  async function loadAssessmentsList(type: AssessmentCategory, labId?: string) {
    try {
      setLoadingList(true);
      const targetLabId =
        labId ||
        folderId ||
        (type === "lab_assessment"
          ? selectedLab?.id
          : selectedCustomFolder?.id);
      const list = await getAssessments({
        type,
        labId: targetLabId,
      });
      setAssessments(list);
    } catch (err) {
      console.error(err);
      toast.error("Failed to load assessments list");
    } finally {
      setLoadingList(false);
    }
  }

  async function handleDeleteAssessment() {
    if (!deleteTargetId) return;
    try {
      const res = await deleteAssessment(deleteTargetId);
      if (res.success) {
        toast.success("Assessment deleted successfully");
        if (selectedCategory !== "lab_assessment" && selectedCustomFolder) {
          loadAssessmentsList(selectedCategory, selectedCustomFolder.id);
        } else if (selectedLab) {
          loadAssessmentsList("lab_assessment", selectedLab.id);
        }
        loadSummary();
        loadFolders();
      } else {
        toast.error(res.error || "Failed to delete assessment");
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to delete assessment");
    } finally {
      setDeleteTargetId(null);
    }
  }

  async function handleAdminViewReport(assessmentId: string) {
    const toastId = toast.loading("Generating PDF report...");
    try {
      const res = await getExternalAssessmentViewReport(assessmentId);
      if (!res.success || !res.data) {
        toast.error(res.error || "Failed to generate report", {
          id: toastId,
        });
        return;
      }
      await exportExternalAssessmentReportPDF(res.data);
      toast.success("Report PDF downloaded!", { id: toastId });
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to generate PDF report",
        { id: toastId },
      );
    }
  }

  async function handleAdminGetReport(assessmentId: string) {
    const toastId = toast.loading("Generating Excel report...");
    try {
      const res = await getExternalAssessmentExcelReport(assessmentId);
      if (!res.success || !res.base64) {
        toast.error(res.error || "Failed to generate report", {
          id: toastId,
        });
        return;
      }
      const byteCharacters = atob(res.base64);
      const byteNumbers = new Array(byteCharacters.length);
      for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
      }
      const blob = new Blob([new Uint8Array(byteNumbers)], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = res.filename || "External_Assessment_Report.xlsx";
      link.click();
      URL.revokeObjectURL(url);
      toast.success("Report Excel downloaded!", { id: toastId });
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to download Excel report",
        { id: toastId },
      );
    }
  }

  async function handleDeleteCustomFolder() {
    if (!deleteFolderTargetId || selectedCategory === "lab_assessment") return;
    try {
      const res =
        selectedCategory === "external_assessment"
          ? await deleteExternalFolder(deleteFolderTargetId)
          : await deleteCodingFolder(deleteFolderTargetId);
      if (res.success) {
        toast.success("Folder and its assessments deleted successfully");
        if (selectedCustomFolder?.id === deleteFolderTargetId) {
          router.push(
            `/admin/assessments${CUSTOM_FOLDER_META[selectedCategory].queryString}`,
          );
        }
        loadFolders();
        loadSummary();
      } else {
        toast.error(res.error || "Failed to delete folder");
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to delete folder");
    } finally {
      setDeleteFolderTargetId(null);
    }
  }

  // Transform raw assessments into flat table data
  const tableData = useMemo<AdminAssessmentTableRow[]>(() => {
    return assessments.map((item) => {
      let status: AdminAssessmentTableRow["status"] = "Not Scheduled";
      if (item.status === "active") {
        status = "Active";
      } else if (item.status === "upcoming") {
        status = "Upcoming";
      } else if (item.status === "ended") {
        status = "Ended";
      } else if (item.startTime && item.endTime) {
        const now = new Date();
        const end = new Date(item.endTime);
        const start = new Date(item.startTime);
        if (now >= start && now <= end) {
          status = "Active";
        } else if (now > end) {
          status = "Ended";
        } else {
          status = "Upcoming";
        }
      }

      const parts = getMultiPartStrategyParts(
        item.strategyType,
        item.strategyConfig,
      );
      const strategyType = parts
        ? `${parts.length} ${parts.length === 1 ? "Part" : "Parts"}`
        : "Random N";

      return {
        id: item.id,
        title: item.title,
        description: item.description,
        assessmentType: item.assessmentType,
        strategyType,
        startTime: item.startTime,
        endTime: item.endTime,
        status,
        createdAt: item.createdAt,
        raw: item,
      };
    });
  }, [assessments]);

  // Table Columns definition matching the screenshot
  const columns = useMemo<ColumnDef<AdminAssessmentTableRow>[]>(
    () => [
      {
        id: "serialNumber",
        header: "#",
        cell: ({ row, table: t }) =>
          t.getState().pagination.pageIndex * t.getState().pagination.pageSize +
          row.index +
          1,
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
          <div className="font-semibold text-foreground">
            {row.getValue("title")}
          </div>
        ),
        enableSorting: true,
      },
      {
        accessorKey: "startTime",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Start Time" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-sm">
            {formatStartTimeDisplay(row.getValue("startTime"))}
          </span>
        ),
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
            <Badge variant="outline" className="capitalize text-xs font-normal">
              {strategy}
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
          return renderStatusBadge(status);
        },
        enableSorting: true,
      },
      {
        accessorKey: "createdAt",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Created" />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-sm">
            {formatCreatedDateDisplay(row.getValue("createdAt"))}
          </span>
        ),
        enableSorting: true,
      },
      {
        id: "actions",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Actions" />
        ),
        enableHiding: false,
        cell: ({ row }) => {
          const item = row.original.raw;
          const activeFolderId =
            folderId ||
            (selectedCategory !== "lab_assessment"
              ? selectedCustomFolder?.id
              : selectedLab?.id);
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="h-8 w-8 p-0">
                  <span className="sr-only">Open menu</span>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {activeFolderId && (
                  <DropdownMenuItem asChild>
                    <Link
                      href={`/admin/assessments/${activeFolderId}/${item.id}/submissions`}
                    >
                      <Users className="w-4 h-4 mr-2" />
                      Submissions
                    </Link>
                  </DropdownMenuItem>
                )}
                {item.assessmentType === "external_assessment" && (
                  <>
                    <DropdownMenuItem
                      onClick={() => handleAdminViewReport(item.id)}
                    >
                      <FileText className="w-4 h-4 mr-2" />
                      View Report
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => handleAdminGetReport(item.id)}
                    >
                      <FileSpreadsheet className="w-4 h-4 mr-2" />
                      Get Report
                    </DropdownMenuItem>
                  </>
                )}
                {isAdmin && (
                  <>
                    <DropdownMenuItem
                      onClick={() => {
                        setEditingAssessment(item);
                        setFormOpen(true);
                      }}
                    >
                      <Pencil className="w-4 h-4 mr-2" />
                      Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => setDeleteTargetId(item.id)}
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
    ],
    [
      isAdmin,
      folderId,
      selectedCategory,
      selectedCustomFolder?.id,
      selectedLab?.id,
    ],
  );

  const table = useReactTable({
    data: tableData,
    columns,
    state: {
      sorting,
      columnFilters,
      columnVisibility,
      globalFilter,
    },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onGlobalFilterChange: setGlobalFilter,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const filteredLabs = availableLabs.filter(
    (lab) =>
      lab.name.toLowerCase().includes(labSearchQuery.toLowerCase()) ||
      (lab.code &&
        lab.code.toLowerCase().includes(labSearchQuery.toLowerCase())) ||
      (lab.description &&
        lab.description.toLowerCase().includes(labSearchQuery.toLowerCase())),
  );

  const activeCustomFolders =
    selectedCategory === "external_assessment"
      ? availableExternalFolders
      : availableCodingFolders;

  const filteredCustomFolders = activeCustomFolders.filter(
    (folder) =>
      folder.name
        .toLowerCase()
        .includes(customFolderSearchQuery.toLowerCase()) ||
      (folder.description &&
        folder.description
          .toLowerCase()
          .includes(customFolderSearchQuery.toLowerCase())),
  );

  const activeCustomMeta =
    selectedCategory !== "lab_assessment"
      ? CUSTOM_FOLDER_META[selectedCategory]
      : null;

  return (
    <div className="flex flex-1 flex-col gap-5 min-h-0 h-full w-full">
      {/* ─── 1. TOP CATEGORY SWITCHER ────────────────────────────────────── */}
      <div className="flex items-center justify-between pb-1">
        <div className="flex items-center gap-1.5 p-1 bg-muted/50 rounded-lg border w-fit">
          <button
            type="button"
            onClick={() => {
              if (folderId) {
                router.push("/admin/assessments");
              } else {
                setSelectedCategory("lab_assessment");
                router.replace("/admin/assessments");
              }
            }}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-all ${
              selectedCategory === "lab_assessment"
                ? "bg-background text-foreground shadow-xs font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <FlaskConical className="h-3.5 w-3.5 text-violet-500" />
            Lab Assessments
            <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-violet-500/10 text-violet-600 dark:text-violet-400 font-normal">
              {loadingFolders && !hasLoadedFolders ? "-" : availableLabs.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setCustomFolderSearchQuery("");
              if (folderId) {
                router.push("/admin/assessments?category=coding_assessment");
              } else {
                setSelectedCategory("coding_assessment");
                router.replace("/admin/assessments?category=coding_assessment");
              }
            }}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-all ${
              selectedCategory === "coding_assessment"
                ? "bg-background text-foreground shadow-xs font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Code2 className="h-3.5 w-3.5 text-cyan-500" />
            Coding Assessments
            <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 font-normal">
              {loadingFolders && !hasLoadedFolders
                ? "-"
                : availableCodingFolders.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setCustomFolderSearchQuery("");
              if (folderId) {
                router.push("/admin/assessments?category=external_assessment");
              } else {
                setSelectedCategory("external_assessment");
                router.replace(
                  "/admin/assessments?category=external_assessment",
                );
              }
            }}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-all ${
              selectedCategory === "external_assessment"
                ? "bg-background text-foreground shadow-xs font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Globe className="h-3.5 w-3.5 text-amber-500" />
            External Assessments
            <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 font-normal">
              {loadingFolders && !hasLoadedFolders
                ? "-"
                : availableExternalFolders.length}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {isAdmin && selectedCategory === "lab_assessment" && !selectedLab && (
            <Button
              size="sm"
              onClick={() => setCreateLabOpen(true)}
              className="gap-1.5 h-8 text-xs font-normal"
            >
              <Plus className="h-3.5 w-3.5" />
              Create Lab Subject
            </Button>
          )}

          {isAdmin &&
            selectedCategory !== "lab_assessment" &&
            !selectedCustomFolder && (
              <Button
                size="sm"
                onClick={() => {
                  setEditingCustomFolder(null);
                  setCreateCustomFolderOpen(true);
                }}
                className="gap-1.5 h-8 text-xs font-normal"
              >
                <Plus className="h-3.5 w-3.5" />
                Create Folder
              </Button>
            )}

          {isAdmin &&
            selectedCategory === "lab_assessment" &&
            selectedLab && (
              <Button
                size="sm"
                onClick={() => {
                  setEditingAssessment(null);
                  setFormOpen(true);
                }}
                className="gap-1.5 h-8 text-xs font-normal"
              >
                <Plus className="h-3.5 w-3.5" />
                Create Lab Assessment
              </Button>
            )}

          {isAdmin &&
            selectedCategory !== "lab_assessment" &&
            selectedCustomFolder &&
            activeCustomMeta && (
              <Button
                size="sm"
                onClick={() => {
                  setEditingAssessment(null);
                  setFormOpen(true);
                }}
                className="gap-1.5 h-8 text-xs font-normal"
              >
                <Plus className="h-3.5 w-3.5" />
                Create {activeCustomMeta.singularAssessmentLabel}
              </Button>
            )}

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              loadFolders();
              loadDialogLookups();
              loadSummary();
              if (
                selectedCategory !== "lab_assessment" &&
                selectedCustomFolder
              ) {
                loadAssessmentsList(
                  selectedCategory,
                  selectedCustomFolder.id,
                );
              } else if (selectedLab) {
                loadAssessmentsList("lab_assessment", selectedLab.id);
              }
            }}
            disabled={loadingFolders}
            className="gap-1.5 h-8 text-xs"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loadingFolders ? "animate-spin" : ""}`}
            />
            Refresh
          </Button>
        </div>
      </div>

      {/* ─── 2. LAB ASSESSMENTS: FOLDERS VIEW (FIRST PAGE) ────────────────── */}
      {selectedCategory === "lab_assessment" && !selectedLab && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              {loadingFolders && !hasLoadedFolders
                ? "Loading lab subjects..."
                : `${filteredLabs.length} lab subject${filteredLabs.length !== 1 ? "s" : ""}`}
            </p>

            {availableLabs.length > 3 && (
              <div className="relative w-full sm:w-60">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Search labs..."
                  value={labSearchQuery}
                  onChange={(e) => setLabSearchQuery(e.target.value)}
                  className="pl-8 h-8 text-xs w-full"
                />
              </div>
            )}
          </div>

          {loadingFolders && !hasLoadedFolders ? (
            <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-lg border border-dashed bg-muted/20">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground mb-2" />
              <p className="text-sm text-muted-foreground">
                Loading lab subject folders...
              </p>
            </div>
          ) : filteredLabs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-lg border border-dashed bg-muted/20">
              <Folder className="h-8 w-8 text-muted-foreground/60 mb-2" />
              <p className="text-sm font-medium text-foreground">
                No lab subject folders found
              </p>
              <p className="text-xs text-muted-foreground mt-1 mb-4">
                Create a lab subject folder to start organizing internal lab
                assessments.
              </p>
              {isAdmin && (
                <Button
                  size="sm"
                  onClick={() => setCreateLabOpen(true)}
                  className="gap-1.5 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Create Lab Subject
                </Button>
              )}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredLabs.map((lab) => (
                <Link
                  key={lab.id}
                  href={`/admin/assessments/${lab.id}`}
                  className="border rounded-lg p-4 flex flex-col gap-3 hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors cursor-pointer min-w-0 bg-card"
                >
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <Folder className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-sm break-words">
                            {lab.name}
                          </span>
                          {lab.code && (
                            <Badge
                              variant="secondary"
                              className="font-mono text-[10px] px-1.5 py-0 font-normal"
                            >
                              {lab.code}
                            </Badge>
                          )}
                          {lab.semester && (
                            <Badge
                              variant="outline"
                              className="text-[10px] px-1.5 py-0 font-normal"
                            >
                              Sem {lab.semester}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {lab.description && (
                    <p className="text-xs text-muted-foreground line-clamp-2">
                      {lab.description}
                    </p>
                  )}

                  <div className="flex items-center justify-between mt-auto pt-2 border-t text-xs text-muted-foreground">
                    <span>
                      {lab.assessmentsCount ?? 0} assessment
                      {(lab.assessmentsCount ?? 0) !== 1 ? "s" : ""}
                    </span>
                    {lab.activeAssessmentsCount > 0 ? (
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                        {lab.activeAssessmentsCount} active
                      </span>
                    ) : (
                      <span>Open Lab &rarr;</span>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ─── CODING & EXTERNAL ASSESSMENTS: FOLDERS VIEW (FIRST PAGE) ─────── */}
      {selectedCategory !== "lab_assessment" &&
        !selectedCustomFolder &&
        activeCustomMeta && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                {loadingFolders && !hasLoadedFolders
                  ? "Loading folders..."
                  : `${filteredCustomFolders.length} folder${filteredCustomFolders.length !== 1 ? "s" : ""}`}
              </p>

              {activeCustomFolders.length > 2 && (
                <div className="relative w-full sm:w-60">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    placeholder="Search folders..."
                    value={customFolderSearchQuery}
                    onChange={(e) => setCustomFolderSearchQuery(e.target.value)}
                    className="pl-8 h-8 text-xs w-full"
                  />
                </div>
              )}
            </div>

            {loadingFolders && !hasLoadedFolders ? (
              <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-lg border border-dashed bg-muted/20">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground mb-2" />
                <p className="text-sm text-muted-foreground">
                  Loading {activeCustomMeta.shortLabel.toLowerCase()} folders...
                </p>
              </div>
            ) : filteredCustomFolders.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-lg border border-dashed bg-muted/20">
                {selectedCategory === "external_assessment" ? (
                  <Globe className="h-8 w-8 text-muted-foreground/60 mb-2" />
                ) : (
                  <Code2 className="h-8 w-8 text-muted-foreground/60 mb-2" />
                )}
                <p className="text-sm font-medium text-foreground">
                  No {activeCustomMeta.shortLabel.toLowerCase()} folders found
                </p>
                <p className="text-xs text-muted-foreground mt-1 mb-4">
                  {activeCustomMeta.emptyDescription}
                </p>
                {isAdmin && (
                  <Button
                    size="sm"
                    onClick={() => {
                      setEditingCustomFolder(null);
                      setCreateCustomFolderOpen(true);
                    }}
                    className="gap-1.5 text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Create Folder
                  </Button>
                )}
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredCustomFolders.map((folder) => (
                  <div
                    key={folder.id}
                    className="border rounded-lg p-4 flex flex-col gap-3 hover:border-primary/50 focus-within:ring-2 focus-within:ring-ring transition-colors cursor-pointer min-w-0 bg-card group relative"
                  >
                    <Link
                      href={`/admin/assessments/${folder.id}`}
                      aria-label={`Open ${folder.name}`}
                      className="absolute inset-0 rounded-lg focus:outline-none"
                    />
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <div
                          className={`p-2 rounded-md shrink-0 mt-0.5 ${activeCustomMeta.badgeBgClass}`}
                        >
                          {selectedCategory === "external_assessment" ? (
                            <Globe className="h-4 w-4" />
                          ) : (
                            <Code2 className="h-4 w-4" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <span className="font-semibold text-sm break-words text-foreground">
                            {folder.name}
                          </span>
                          {folder.description && (
                            <p className="text-xs text-muted-foreground line-clamp-2 mt-0.5">
                              {folder.description}
                            </p>
                          )}
                        </div>
                      </div>

                      {isAdmin && (
                        <div className="relative z-10 flex items-center gap-1 shrink-0">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground hover:text-foreground"
                            onClick={() => {
                              setEditingCustomFolder(folder);
                              setCreateCustomFolderOpen(true);
                            }}
                            title="Edit Folder"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground hover:text-destructive"
                            onClick={() => setDeleteFolderTargetId(folder.id)}
                            title="Delete Folder"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between mt-auto pt-2 border-t text-xs text-muted-foreground">
                      <span>
                        {folder.assessmentsCount ?? 0} assessment
                        {(folder.assessmentsCount ?? 0) !== 1 ? "s" : ""}
                      </span>
                      {folder.activeAssessmentsCount > 0 ? (
                        <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                          {folder.activeAssessmentsCount} active
                        </span>
                      ) : (
                        <span className="group-hover:text-primary transition-colors">
                          Open Folder &rarr;
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

      {/* ─── 3. INSIDE FOLDER: DATA TABLE VIEW ──────────────────────────────── */}
      {((selectedCategory !== "lab_assessment" && selectedCustomFolder) ||
        (selectedCategory === "lab_assessment" && selectedLab)) && (
        <div className="flex flex-1 flex-col gap-4 min-h-0 h-full w-full">
          {/* Table Toolbar: Search & View Options */}
          <div className="flex items-center justify-between gap-3">
            <div className="relative w-full max-w-sm">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search assessments..."
                value={globalFilter ?? ""}
                onChange={(e) => setGlobalFilter(e.target.value)}
                className="pl-8 h-9"
              />
            </div>
            <DataTableViewOptions table={table} />
          </div>

          {/* Table View Matching Exact Exams Table */}
          <div className="overflow-auto rounded-lg border flex-1 min-h-0 relative bg-card">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-muted/80 backdrop-blur-xs">
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id}>
                    {headerGroup.headers.map((header) => (
                      <TableHead key={header.id}>
                        {header.isPlaceholder
                          ? null
                          : flexRender(
                              header.column.columnDef.header,
                              header.getContext(),
                            )}
                      </TableHead>
                    ))}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {loadingList ? (
                  <TableRow>
                    <TableCell
                      colSpan={columns.length}
                      className="h-48 text-center"
                    >
                      <div className="flex items-center justify-center gap-2 text-muted-foreground">
                        <Loader2 className="h-5 w-5 animate-spin" />
                        <span>Loading assessments...</span>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : table.getRowModel().rows?.length > 0 ? (
                  table.getRowModel().rows.map((row) => (
                    <TableRow
                      key={row.id}
                      data-state={row.getIsSelected() && "selected"}
                      className="hover:bg-muted/40"
                    >
                      {row.getVisibleCells().map((cell) => (
                        <TableCell key={cell.id} className="py-3">
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext(),
                          )}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={columns.length}
                      className="h-48 text-center text-muted-foreground"
                    >
                      <div className="flex flex-col items-center justify-center gap-2">
                        <GraduationCap className="h-8 w-8 text-muted-foreground/60" />
                        <p className="font-medium">No assessments found</p>
                        <p className="text-xs text-muted-foreground">
                          {selectedCategory === "lab_assessment"
                            ? `No assessments created in ${selectedLab?.name || "this lab"} yet.`
                            : `No ${activeCustomMeta?.shortLabel.toLowerCase() || "coding"} assessments created yet.`}
                        </p>
                      </div>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>

          {/* Standard TanStack Pagination Footer at bottom */}
          <DataTablePagination table={table} />
        </div>
      )}

      {/* ─── CREATE LAB SUBJECT DIALOG ─────────────────────────────────────── */}
      <CreateLabDialog
        open={createLabOpen}
        onClose={() => setCreateLabOpen(false)}
        onCreated={(newLab) => {
          setAvailableLabs((prev) => [newLab, ...prev]);
        }}
      />

      {/* ─── CREATE / EDIT ASSESSMENT DIALOG ──────────────────────────────────── */}
      <AssessmentFormDialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        initial={editingAssessment}
        fixedLabId={
          editingAssessment
            ? null
            : selectedCategory !== "lab_assessment"
              ? selectedCustomFolder?.id || null
              : selectedLab?.id || null
        }
        categoryType={
          editingAssessment
            ? (editingAssessment.assessmentType as AssessmentCategory)
            : selectedCategory
        }
        availableLabs={availableLabs}
        availableCodingFolders={availableCodingFolders}
        availableExternalFolders={availableExternalFolders}
        availableCollections={availableCollections}
        availableGroups={availableGroups}
        availableFaculty={availableFaculty}
        availableStudents={availableStudents}
        onSaved={() => {
          setFormOpen(false);
          if (selectedCategory !== "lab_assessment" && selectedCustomFolder) {
            loadAssessmentsList(selectedCategory, selectedCustomFolder.id);
          } else if (selectedLab) {
            loadAssessmentsList("lab_assessment", selectedLab.id);
          }
          loadSummary();
          loadFolders();
        }}
      />

      {/* ─── CONFIRM DELETE CUSTOM FOLDER ───────────────────────────────────── */}
      <AlertDialog
        open={Boolean(deleteFolderTargetId)}
        onOpenChange={(open) => !open && setDeleteFolderTargetId(null)}
      >
        <AlertDialogContent className="w-[95vw] sm:max-w-md p-4 sm:p-6">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-base sm:text-lg">
              Delete {activeCustomMeta?.folderTypeLabel || "Folder"}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs sm:text-sm">
              Are you sure you want to delete this folder? All{" "}
              {activeCustomMeta?.shortLabel.toLowerCase() || "coding"}{" "}
              assessments and student assignments inside this folder will also
              be deleted. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col-reverse sm:flex-row gap-2 sm:gap-0">
            <AlertDialogCancel className="w-full sm:w-auto text-xs sm:text-sm">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteCustomFolder}
              className="w-full sm:w-auto bg-destructive text-destructive-foreground hover:bg-destructive/90 text-xs sm:text-sm"
            >
              Delete Folder
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ─── CREATE / EDIT CUSTOM FOLDER DIALOG ─────────────────────────────── */}
      {selectedCategory !== "lab_assessment" && (
        <CustomFolderDialog
          open={createCustomFolderOpen}
          category={selectedCategory}
          onClose={() => {
            setCreateCustomFolderOpen(false);
            setEditingCustomFolder(null);
          }}
          initial={editingCustomFolder}
          onSaved={() => {
            loadFolders();
            loadSummary();
          }}
        />
      )}

      {/* ─── CONFIRM DELETE ASSESSMENT ────────────────────────────────────────── */}
      <AlertDialog
        open={Boolean(deleteTargetId)}
        onOpenChange={(open) => !open && setDeleteTargetId(null)}
      >
        <AlertDialogContent className="w-[95vw] sm:max-w-md p-4 sm:p-6">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-base sm:text-lg">
              Delete Assessment
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs sm:text-sm">
              Are you sure you want to delete this assessment? This will delete
              all section assignments and student submissions associated with
              it. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col-reverse sm:flex-row gap-2 sm:gap-0">
            <AlertDialogCancel className="w-full sm:w-auto text-xs sm:text-sm">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteAssessment}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90 w-full sm:w-auto text-xs sm:text-sm"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ─── CREATE LAB SUBJECT DIALOG ───────────────────────────────────────────────

function CreateLabDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (newLab: any) => void;
}) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [semester, setSemester] = useState<number | "">("");
  const [submitting, setSubmitting] = useState(false);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("Please enter a Lab Subject name");
      return;
    }
    try {
      setSubmitting(true);
      const res = await createLab({
        name: name.trim(),
        code: code.trim() || undefined,
        description: description.trim() || undefined,
        semester: semester ? Number(semester) : undefined,
      });
      if (res.success && res.lab) {
        toast.success("Lab subject created successfully");
        onCreated(res.lab);
        setName("");
        setCode("");
        setDescription("");
        setSemester("");
        onClose();
      } else {
        toast.error(res.error || "Failed to create lab subject");
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to create lab subject");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[95vw] sm:max-w-md p-0 gap-0 flex flex-col max-h-[85vh] overflow-hidden">
        <DialogHeader className="p-4 sm:p-6 pb-3 border-b shrink-0 bg-background">
          <DialogTitle className="text-base sm:text-lg">
            Create Lab Subject Folder
          </DialogTitle>
          <DialogDescription className="text-xs sm:text-sm">
            Add a new lab subject folder to organize and group related lab
            assessments.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleCreate} className="flex flex-col flex-1 min-h-0">
          <div className="space-y-4 px-4 sm:px-6 py-4 flex-1 overflow-y-auto">
            <div className="space-y-1.5">
              <Label htmlFor="lab-name" className="text-xs sm:text-sm">
                Lab Subject Name *
              </Label>
              <Input
                id="lab-name"
                placeholder="e.g. Database Management Systems Laboratory"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="text-xs sm:text-sm"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="lab-code" className="text-xs sm:text-sm">
                  Subject Code
                </Label>
                <Input
                  id="lab-code"
                  placeholder="e.g. CS3301"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="text-xs sm:text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="lab-sem" className="text-xs sm:text-sm">
                  Semester
                </Label>
                <Input
                  id="lab-sem"
                  type="number"
                  min={1}
                  max={8}
                  placeholder="e.g. 3"
                  value={semester}
                  onChange={(e) =>
                    setSemester(e.target.value ? Number(e.target.value) : "")
                  }
                  className="text-xs sm:text-sm"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="lab-desc" className="text-xs sm:text-sm">
                Description
              </Label>
              <Textarea
                id="lab-desc"
                placeholder="Optional syllabus, course overview, or department notes..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                className="text-xs sm:text-sm"
              />
            </div>
          </div>

          <DialogFooter className="px-4 sm:px-6 py-3.5 border-t bg-muted/40 shrink-0 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={submitting}
              className="text-xs sm:text-sm h-9 px-4"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={submitting}
              className="gap-1.5 text-xs sm:text-sm h-9 px-4"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              Create Lab Subject
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─── ASSESSMENT FORM DIALOG (CREATE / EDIT) ──────────────────────────────────

function AssessmentFormDialog({
  open,
  onClose,
  initial,
  categoryType,
  fixedLabId,
  availableLabs,
  availableCodingFolders = [],
  availableExternalFolders = [],
  availableCollections,
  availableGroups,
  availableFaculty,
  availableStudents = [],
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  initial: AssessmentItem | null;
  categoryType: AssessmentCategory;
  fixedLabId?: string | null;
  availableLabs: any[];
  availableCodingFolders?: any[];
  availableExternalFolders?: any[];
  availableCollections: any[];
  availableGroups: any[];
  availableFaculty: any[];
  availableStudents?: any[];
  onSaved: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);

  const category = initial
    ? (initial.assessmentType as AssessmentCategory)
    : categoryType;
  const isLab = category === "lab_assessment";
  const isExternal = category === "external_assessment";
  const customFoldersForCategory = isExternal
    ? availableExternalFolders
    : availableCodingFolders;
  const customMeta =
    category !== "lab_assessment" ? CUSTOM_FOLDER_META[category] : null;

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [selectedLabId, setSelectedLabId] = useState<string>("");
  const [selectedCollectionIds, setSelectedCollectionIds] = useState<string[]>(
    [],
  );
  const [selectedExerciseIds, setSelectedExerciseIds] = useState<string[]>([]);
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [totalMarks, setTotalMarks] = useState(100);
  const [questionCount, setQuestionCount] = useState(isLab ? 2 : 3);
  const [startTimeInput, setStartTimeInput] = useState("");
  const [endTimeInput, setEndTimeInput] = useState("");
  const [requireShieldIt, setRequireShieldIt] = useState(true);
  const [collectionSearch, setCollectionSearch] = useState("");
  const [collectionsOpen, setCollectionsOpen] = useState(false);
  const [groupSearch, setGroupSearch] = useState("");
  const [facultySearchByGroup, setFacultySearchByGroup] = useState<
    Record<string, string>
  >({});
  const collectionsContainerRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);

  const [groupAssignments, setGroupAssignments] = useState<
    { groupId: string; facultyIds: string[] }[]
  >([]);
  const [individualAssignments, setIndividualAssignments] = useState<
    ExternalIndividualAssignment[]
  >([]);
  const [studentSearch, setStudentSearch] = useState("");
  const [defaultIndividualFacultyId, setDefaultIndividualFacultyId] =
    useState<string>("");
  const [codingParts, setCodingParts] = useState<CodingAssessmentPart[]>(() => [
    createDefaultCodingPart(1),
  ]);
  const [unsupportedLegacyStrategy, setUnsupportedLegacyStrategy] = useState<
    string | null
  >(null);

  const partsLocked = Boolean(
    initial && !isLab && ((initial as any).isOngoing || (initial as any).hasAttempts),
  );
  const partsLockReason = (initial as any)?.isOngoing
    ? "Parts cannot be modified while the coding assessment is ongoing."
    : (initial as any)?.hasAttempts
      ? "Parts cannot be modified after students have already started this assessment."
      : null;

  const selectedLabObj = availableLabs.find((l) => l.id === selectedLabId);
  const selectedCustomFolderObj = customFoldersForCategory?.find(
    (f) => f.id === selectedLabId,
  );

  const filteredCollections = availableCollections.filter(
    (c) =>
      c.title.toLowerCase().includes(collectionSearch.toLowerCase()) ||
      (c.description &&
        c.description.toLowerCase().includes(collectionSearch.toLowerCase())),
  );

  useEffect(() => {
    if (!collectionsOpen) return;

    function handleClickOutside(event: MouseEvent) {
      if (
        collectionsContainerRef.current &&
        !collectionsContainerRef.current.contains(event.target as Node)
      ) {
        setCollectionsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [collectionsOpen]);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      setCollectionsOpen(false);
      setCollectionSearch("");
      setGroupSearch("");
      setFacultySearchByGroup({});
      setStudentSearch("");
      setDefaultIndividualFacultyId("");
      return;
    }

    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    if (initial) {
      setTitle(initial.title || "");
      setDescription(initial.description || "");
      setSelectedLabId(initial.labId || "");
      setSelectedCollectionIds(
        (initial as any).collections?.map((c: any) => c.collectionId) || [],
      );
      setDurationMinutes(initial.durationMinutes || 60);
      setTotalMarks(Number((initial as any).gradingConfig?.totalMarks) || 100);
      setQuestionCount(
        Number((initial as any).strategyConfig?.count) || (isLab ? 2 : 3),
      );
      setStartTimeInput(toDatetimeLocalString(initial.startTime));
      setEndTimeInput(toDatetimeLocalString(initial.endTime));
      setRequireShieldIt(initial.requireShieldIt ?? true);

      if (!isLab) {
        setUnsupportedLegacyStrategy(null);
        const existingParts = getMultiPartStrategyParts(
          initial.strategyType,
          initial.strategyConfig,
        );
        if (existingParts && existingParts.length > 0) {
          setCodingParts(existingParts);
        } else {
          // Legacy single-part coding assessment fallback: preserve original strategy
          const legacyConfig = (initial as any).strategyConfig ?? {};
          const legacyGrading = (initial as any).gradingConfig ?? {};
          const joinedCols: string[] =
            (initial as any).collections?.map((c: any) => c.collectionId) || [];
          const legacyCols: string[] =
            joinedCols.length > 0
              ? joinedCols
              : Array.isArray(legacyConfig.collectionIds)
                ? legacyConfig.collectionIds.filter(
                    (id: unknown): id is string =>
                      typeof id === "string" && id.trim().length > 0,
                  )
                : [];
          const legacyMarks = Number(legacyGrading.totalMarks) || 100;

          if (initial.strategyType === "fixed_set") {
            const legacyQuestionIds = Array.isArray(legacyConfig.questionIds)
              ? legacyConfig.questionIds.filter(
                  (id: unknown): id is string =>
                    typeof id === "string" && id.trim().length > 0,
                )
              : [];
            setCodingParts([
              {
                id: "part-1",
                title: "Part 1",
                collectionIds: legacyCols,
                strategyType: "fixed_set",
                questionIds: legacyQuestionIds,
                totalMarks: legacyMarks,
              },
            ]);
          } else if (initial.strategyType === "difficulty_mix") {
            const easy = Math.max(0, Math.floor(Number(legacyConfig.easy) || 0));
            const medium = Math.max(
              0,
              Math.floor(Number(legacyConfig.medium) || 0),
            );
            const hard = Math.max(0, Math.floor(Number(legacyConfig.hard) || 0));
            const totalQuestions = easy + medium + hard;

            let easyMarks = 0;
            let mediumMarks = 0;
            let hardMarks = 0;

            if (initial.gradingStrategy === "difficulty_based") {
              easyMarks = Math.max(
                0,
                Number(legacyGrading.easyWeight ?? 5) || 0,
              );
              mediumMarks = Math.max(
                0,
                Number(legacyGrading.mediumWeight ?? 10) || 0,
              );
              hardMarks = Math.max(
                0,
                Number(legacyGrading.hardWeight ?? 20) || 0,
              );
            } else if (initial.gradingStrategy === "lab_external") {
              easyMarks = Math.max(0, Number(legacyGrading.easyMarks) || 0);
              mediumMarks = Math.max(0, Number(legacyGrading.mediumMarks) || 0);
              hardMarks = Math.max(0, Number(legacyGrading.hardMarks) || 0);
            } else if (totalQuestions > 0) {
              const perQuestion = roundMarks(legacyMarks / totalQuestions);
              easyMarks = perQuestion;
              mediumMarks = perQuestion;
              hardMarks = perQuestion;
            }

            const computedTotal = computeDifficultyMixTotalMarks({
              easy,
              medium,
              hard,
              easyMarks,
              mediumMarks,
              hardMarks,
            });

            setCodingParts([
              {
                id: "part-1",
                title: "Part 1",
                collectionIds: legacyCols,
                strategyType: "difficulty_mix",
                easy,
                medium,
                hard,
                easyMarks,
                mediumMarks,
                hardMarks,
                totalMarks: computedTotal || legacyMarks,
              },
            ]);
          } else if (initial.strategyType === "random_n") {
            const legacyCount = Number(legacyConfig.count) || 3;
            setCodingParts([
              {
                id: "part-1",
                title: "Part 1",
                collectionIds: legacyCols,
                strategyType: "random_n",
                count: legacyCount,
                totalMarks: legacyMarks,
              },
            ]);
          } else {
            // Do not silently convert unsupported legacy strategies (e.g. lab_external)
            setUnsupportedLegacyStrategy(initial.strategyType || "unknown");
            setCodingParts([]);
          }
        }
      }

      const savedExIds = (initial as any).strategyConfig?.exerciseIds;
      if (Array.isArray(savedExIds)) {
        setSelectedExerciseIds(savedExIds);
      } else {
        const lab = availableLabs.find((l) => l.id === initial.labId);
        setSelectedExerciseIds(lab?.exercises?.map((e: any) => e.id) || []);
      }

      const map: Record<string, string[]> = {};
      for (const g of (initial as any).groups || []) {
        map[g.groupId] = [];
      }
      for (const gf of (initial as any).groupFaculty || []) {
        if (!map[gf.groupId]) map[gf.groupId] = [];
        map[gf.groupId].push(gf.facultyId);
      }

      setGroupAssignments(
        Object.entries(map).map(([groupId, facultyIds]) => ({
          groupId,
          facultyIds,
        })),
      );
      setIndividualAssignments(
        isExternal
          ? getIndividualAssignmentsFromConfig(initial.strategyConfig)
          : [],
      );
    } else {
      setTitle("");
      setDescription("");
      setSelectedCollectionIds([]);
      setDurationMinutes(60);
      setTotalMarks(100);
      setQuestionCount(isLab ? 2 : 3);
      const now = new Date();
      const defaultEnd = new Date(now.getTime() + 3 * 60 * 60 * 1000);
      setStartTimeInput(toDatetimeLocalString(now));
      setEndTimeInput(toDatetimeLocalString(defaultEnd));
      setRequireShieldIt(true);
      setUnsupportedLegacyStrategy(null);

      if (categoryType === "lab_assessment") {
        const targetId = fixedLabId || availableLabs[0]?.id || "";
        setSelectedLabId(targetId);

        if (targetId) {
          const lab = availableLabs.find((l) => l.id === targetId);
          setSelectedExerciseIds(lab?.exercises?.map((e: any) => e.id) || []);
          const labCols = (lab?.exercises || [])
            .map((e: any) => e.collectionId)
            .filter(Boolean);
          if (labCols.length > 0) {
            setSelectedCollectionIds(Array.from(new Set(labCols)));
          }

          if (lab?.facultyAssignments && lab.facultyAssignments.length > 0) {
            const map: Record<string, string[]> = {};
            for (const fa of lab.facultyAssignments) {
              if (!map[fa.groupId]) map[fa.groupId] = [];
              if (!map[fa.groupId].includes(fa.facultyId)) {
                map[fa.groupId].push(fa.facultyId);
              }
            }
            setGroupAssignments(
              Object.entries(map).map(([groupId, facultyIds]) => ({
                groupId,
                facultyIds,
              })),
            );
          } else {
            setGroupAssignments([]);
          }
        } else {
          setSelectedExerciseIds([]);
          setGroupAssignments([]);
        }
      } else {
        const targetFolderId =
          fixedLabId || customFoldersForCategory[0]?.id || "";
        setSelectedLabId(targetFolderId);
        setSelectedExerciseIds([]);
        setGroupAssignments([]);
        setIndividualAssignments([]);
        setCodingParts([createDefaultCodingPart(1)]);
      }
    }
  }, [
    initial,
    open,
    categoryType,
    fixedLabId,
    availableLabs,
    customFoldersForCategory,
  ]);

  function handleCodingFolderSelect(folderId: string) {
    setSelectedLabId(folderId);
  }

  function handleLabSelect(labId: string) {
    setSelectedLabId(labId);
    const targetLab = availableLabs.find((l) => l.id === labId);
    if (targetLab) {
      setSelectedExerciseIds(targetLab.exercises?.map((e: any) => e.id) || []);
      const labCols = (targetLab.exercises || [])
        .map((e: any) => e.collectionId)
        .filter(Boolean);
      if (labCols.length > 0 && selectedCollectionIds.length === 0) {
        setSelectedCollectionIds(Array.from(new Set(labCols)));
      }
    }

    if (
      targetLab?.facultyAssignments &&
      targetLab.facultyAssignments.length > 0
    ) {
      const map: Record<string, string[]> = {};
      for (const fa of targetLab.facultyAssignments) {
        if (!map[fa.groupId]) map[fa.groupId] = [];
        if (!map[fa.groupId].includes(fa.facultyId)) {
          map[fa.groupId].push(fa.facultyId);
        }
      }
      const populated = Object.entries(map).map(([groupId, facultyIds]) => ({
        groupId,
        facultyIds,
      }));
      setGroupAssignments(populated);
      toast.info(
        `Auto-loaded ${populated.length} section assignment(s) from ${targetLab.name}`,
      );
    } else {
      setGroupAssignments([]);
    }
  }

  function toggleGroup(groupId: string) {
    setGroupAssignments((prev) => {
      const exists = prev.find((item) => item.groupId === groupId);
      if (exists) {
        return prev.filter((item) => item.groupId !== groupId);
      } else {
        return [...prev, { groupId, facultyIds: [] }];
      }
    });
  }

  function setFacultyForGroup(groupId: string, facultyId: string) {
    setGroupAssignments((prev) =>
      prev.map((item) => {
        if (item.groupId === groupId) {
          const has = item.facultyIds.includes(facultyId);
          return {
            ...item,
            facultyIds: has
              ? item.facultyIds.filter((f) => f !== facultyId)
              : [...item.facultyIds, facultyId],
          };
        }
        return item;
      }),
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    if (!title.trim()) {
      toast.error("Please enter an assessment title");
      return;
    }

    if (isLab && !selectedLabId) {
      toast.error("Please select a target Lab for this assessment");
      return;
    }

    if (!startTimeInput) {
      toast.error("Please set a Start Date & Time for this assessment");
      return;
    }

    if (!endTimeInput) {
      toast.error("Please set an End Date & Time for this assessment");
      return;
    }

    const startDate = new Date(startTimeInput);
    const endDate = new Date(endTimeInput);
    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
      toast.error("Please provide valid Start and End dates");
      return;
    }

    if (endDate <= startDate) {
      toast.error("End Date & Time must be after Start Date & Time");
      return;
    }

    if (
      groupAssignments.length === 0 &&
      (!isExternal || individualAssignments.length === 0)
    ) {
      toast.error(
        isExternal
          ? "Please assign at least one section/group or individual student to this assessment"
          : "Please assign at least one section/group to this assessment",
      );
      return;
    }

    if (!isLab) {
      if (unsupportedLegacyStrategy) {
        toast.error(
          `Legacy strategy "${unsupportedLegacyStrategy}" cannot be converted to multi-part coding assessments.`,
        );
        return;
      }

      if (partsLocked && initial) {
        try {
          setSubmitting(true);
          const payload: UpsertAssessmentInput = {
            id: initial.id,
            title: title.trim(),
            description: description.trim() || null,
            assessmentType: category,
            labId: selectedLabId || null,
            durationMinutes: Number(durationMinutes) || 60,
            startTime: startTimeInput ? new Date(startTimeInput) : null,
            endTime: endTimeInput ? new Date(endTimeInput) : null,
            requiresPin: false,
            requireShieldIt,
            strategyType: initial.strategyType,
            strategyConfig: initial.strategyConfig,
            gradingStrategy: initial.gradingStrategy,
            gradingConfig: initial.gradingConfig,
            groupAssignments,
            ...(isExternal ? { individualAssignments } : {}),
          };

          const res = await upsertAssessment(payload);
          if (res.success) {
            toast.success(
              `${customMeta?.singularAssessmentLabel || "Assessment"} updated successfully`,
            );
            onSaved();
          } else {
            toast.error(res.error || "Failed to save assessment");
          }
        } catch (err: any) {
          toast.error(err.message || "Failed to save assessment");
        } finally {
          setSubmitting(false);
        }
        return;
      }

      const validation = validateCodingAssessmentParts(codingParts);
      if (!validation.valid) {
        toast.error(validation.error);
        return;
      }

      try {
        setSubmitting(true);
        const payload: UpsertAssessmentInput = {
          id: initial?.id,
          title: title.trim(),
          description: description.trim() || null,
          assessmentType: category,
          labId: selectedLabId || null,
          durationMinutes: Number(durationMinutes) || 60,
          totalMarks: computeExamTotalMarksFromParts(validation.normalizedParts),
          startTime: startTimeInput ? new Date(startTimeInput) : null,
          endTime: endTimeInput ? new Date(endTimeInput) : null,
          requiresPin: false,
          requireShieldIt,
          strategyType: "multi_part",
          gradingStrategy: "multi_part",
          parts: validation.normalizedParts,
          groupAssignments,
          ...(isExternal ? { individualAssignments } : {}),
        };

        const res = await upsertAssessment(payload);
        if (res.success) {
          const label = customMeta?.singularAssessmentLabel || "Assessment";
          toast.success(
            initial
              ? `${label} updated successfully`
              : `${label} created successfully`,
          );
          onSaved();
        } else {
          toast.error(res.error || "Failed to save assessment");
        }
      } catch (err: any) {
        toast.error(err.message || "Failed to save assessment");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const finalCollectionIds = Array.from(new Set(selectedCollectionIds));

    if (finalCollectionIds.length === 0) {
      toast.error("Please select at least one problem collection");
      return;
    }

    try {
      setSubmitting(true);

      const payload: UpsertAssessmentInput = {
        id: initial?.id,
        title: title.trim(),
        description: description.trim() || null,
        assessmentType: category,
        labId: selectedLabId || null,
        durationMinutes: Number(durationMinutes) || 60,
        totalMarks: Number(totalMarks) || 100,
        startTime: startTimeInput ? new Date(startTimeInput) : null,
        endTime: endTimeInput ? new Date(endTimeInput) : null,
        requiresPin: false,
        requireShieldIt,
        strategyType: "random_n",
        strategyConfig: {
          count: Number(questionCount) || (isLab ? 2 : 3),
          collectionIds: finalCollectionIds,
          ...(isLab && selectedExerciseIds.length > 0
            ? { exerciseIds: selectedExerciseIds }
            : {}),
        },
        gradingStrategy: "linear",
        gradingConfig: {
          totalMarks: Number(totalMarks) || 100,
        },
        groupAssignments,
      };

      const res = await upsertAssessment(payload);
      if (res.success) {
        toast.success(
          initial
            ? `${isLab ? "Lab" : "Coding"} Assessment updated successfully`
            : `${isLab ? "Lab" : "Coding"} Assessment created successfully`,
        );
        onSaved();
      } else {
        toast.error(res.error || "Failed to save assessment");
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to save assessment");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[95vw] sm:max-w-2xl max-h-[88vh] flex flex-col p-0 gap-0 overflow-hidden shadow-2xl">
        <DialogHeader className="p-4 sm:p-6 pb-3 border-b shrink-0 bg-background">
          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2 pr-6">
            <DialogTitle className="flex items-center gap-2 text-base sm:text-lg font-medium">
              {initial
                ? isLab
                  ? "Edit Lab Assessment"
                  : `Edit ${customMeta?.singularAssessmentLabel || "Assessment"}`
                : isLab
                  ? "Create Lab Assessment"
                  : `Create ${customMeta?.singularAssessmentLabel || "Assessment"}`}
            </DialogTitle>
            <Badge
              variant="outline"
              className="gap-1.5 py-1 px-2.5 font-normal text-xs w-fit"
            >
              {isLab ? (
                <>
                  <FlaskConical className="h-3.5 w-3.5 text-muted-foreground" />
                  Lab Assessment
                </>
              ) : isExternal ? (
                <>
                  <Globe className="h-3.5 w-3.5 text-muted-foreground" />
                  External Assessment
                </>
              ) : (
                <>
                  <Code2 className="h-3.5 w-3.5 text-muted-foreground" />
                  Coding Assessment
                </>
              )}
            </Badge>
          </div>
          <DialogDescription className="text-xs sm:text-sm">
            {isLab
              ? "Configure lab assessment parameters, exercises, total marks, and assign faculty."
              : `Configure ${(customMeta?.singularAssessmentLabel || "coding assessment").toLowerCase()} parameters, problem collections, total marks, and assign faculty.`}
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={handleSubmit}
          className="flex flex-col flex-1 min-h-0 overflow-hidden"
        >
          {/* Scrollable Form Fields Area */}
          <div className="flex-1 overflow-y-auto min-h-0 space-y-4 sm:space-y-5 px-4 sm:px-6 py-4">
            {/* Title & Description */}
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="title" className="text-xs sm:text-sm">
                  Title *
                </Label>
                <Input
                  id="title"
                  placeholder={
                    isLab
                      ? "e.g. Data Structures Lab Internal 1"
                      : isExternal
                        ? "e.g. External Practical Assessment 1"
                        : "e.g. Midterm Coding Assessment"
                  }
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="text-xs sm:text-sm"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="desc" className="text-xs sm:text-sm">
                  Description
                </Label>
                <Textarea
                  id="desc"
                  placeholder="Optional instructions or syllabus notes..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={2}
                  className="text-xs sm:text-sm"
                />
              </div>
            </div>

            {/* Category-Specific Target & Problem Collections Selection */}
            {isLab && (
              <div className="space-y-1.5 border-t pt-3">
                <Label className="text-xs sm:text-sm">
                  Target Lab Subject *
                </Label>
                {fixedLabId && selectedLabObj ? (
                  <div className="flex items-center justify-between p-3 border rounded-lg bg-muted/40 text-xs sm:text-sm">
                    <div className="flex items-center gap-2">
                      <Folder className="h-4 w-4 text-muted-foreground" />
                      <span className="font-medium">{selectedLabObj.name}</span>
                    </div>
                    {selectedLabObj.code && (
                      <Badge variant="outline" className="font-mono text-xs">
                        {selectedLabObj.code}
                      </Badge>
                    )}
                  </div>
                ) : (
                  <Select value={selectedLabId} onValueChange={handleLabSelect}>
                    <SelectTrigger className="text-xs sm:text-sm">
                      <SelectValue placeholder="Select a Lab..." />
                    </SelectTrigger>
                    <SelectContent>
                      {availableLabs.map((lab) => (
                        <SelectItem
                          key={lab.id}
                          value={lab.id}
                          className="text-xs sm:text-sm"
                        >
                          {lab.name} {lab.code ? `(${lab.code})` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}

            {!isLab && (
              <div className="space-y-1.5 border-t pt-3">
                <Label className="text-xs sm:text-sm">Folder *</Label>
                {fixedLabId && selectedCustomFolderObj ? (
                  <div className="flex items-center justify-between p-3 border rounded-lg bg-muted/40 text-xs sm:text-sm">
                    <div className="flex items-center gap-2">
                      {isExternal ? (
                        <Globe className="h-4 w-4 text-amber-500" />
                      ) : (
                        <Code2 className="h-4 w-4 text-cyan-500" />
                      )}
                      <span className="font-medium text-foreground">
                        {selectedCustomFolderObj.name}
                      </span>
                      {selectedCustomFolderObj.description && (
                        <span className="text-xs text-muted-foreground hidden sm:inline">
                          — {selectedCustomFolderObj.description}
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <Select
                    value={selectedLabId}
                    onValueChange={handleCodingFolderSelect}
                  >
                    <SelectTrigger className="text-xs sm:text-sm">
                      <SelectValue placeholder="Select a Folder..." />
                    </SelectTrigger>
                    <SelectContent>
                      {customFoldersForCategory.map((f) => (
                        <SelectItem
                          key={f.id}
                          value={f.id}
                          className="text-xs sm:text-sm"
                        >
                          {f.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}

            {/* Multi-Part Builder (Coding Assessments) vs Single-Collection Picker (Lab Assessments) */}
            {!isLab ? (
              unsupportedLegacyStrategy ? (
                <div className="space-y-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-xs sm:text-sm">
                  <p className="font-semibold text-amber-700 dark:text-amber-400">
                    Unsupported legacy strategy: {unsupportedLegacyStrategy}
                  </p>
                  <p className="text-muted-foreground">
                    This coding assessment uses the legacy{" "}
                    <span className="font-mono font-medium text-foreground">
                      {unsupportedLegacyStrategy}
                    </span>{" "}
                    strategy, which cannot be converted to multi-part coding
                    assessments without changing its grading rules. Please
                    manage it from Exams or create a new multi-part coding
                    assessment.
                  </p>
                </div>
              ) : (
                <CodingPartsBuilder
                  parts={codingParts}
                  onChange={setCodingParts}
                  availableCollections={availableCollections}
                  locked={partsLocked}
                  lockReason={partsLockReason}
                  isExternal={isExternal}
                />
              )
            ) : (
              <div className="space-y-3 border-t pt-3">
              <div className="space-y-1.5" ref={collectionsContainerRef}>
                <div className="flex items-center justify-between">
                  <Label className="text-xs sm:text-sm font-medium">
                    Select Collections *
                  </Label>
                  {selectedCollectionIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedCollectionIds([])}
                      className="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      Clear selection
                    </button>
                  )}
                </div>

                <Button
                  type="button"
                  variant="outline"
                  role="combobox"
                  aria-expanded={collectionsOpen}
                  onClick={() => setCollectionsOpen((prev) => !prev)}
                  className="w-full justify-between text-xs sm:text-sm h-9 font-normal bg-background px-3"
                >
                  <span className="truncate">
                    {selectedCollectionIds.length === 0
                      ? "Choose problem collections..."
                      : selectedCollectionIds.length === 1
                        ? availableCollections.find(
                            (c) => c.id === selectedCollectionIds[0],
                          )?.title || "1 collection selected"
                        : `${selectedCollectionIds.length} collections selected`}
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 opacity-50 shrink-0 ml-2 transition-transform ${
                      collectionsOpen ? "rotate-180" : ""
                    }`}
                  />
                </Button>

                {/* Selected Collections Badges */}
                {selectedCollectionIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1 max-h-24 overflow-y-auto">
                    {selectedCollectionIds.map((id) => {
                      const col = availableCollections.find((c) => c.id === id);
                      if (!col) return null;
                      return (
                        <Badge
                          key={id}
                          variant="secondary"
                          className="text-[11px] font-normal gap-1 pl-2 pr-1 py-0.5"
                        >
                          <span className="truncate max-w-[180px]">
                            {col.title}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedCollectionIds((prev) =>
                                prev.filter((i) => i !== id),
                              )
                            }
                            className="hover:text-destructive text-muted-foreground ml-0.5 cursor-pointer text-xs"
                          >
                            ×
                          </button>
                        </Badge>
                      );
                    })}
                  </div>
                )}

                {collectionsOpen && (
                  <div className="rounded-md border bg-popover text-popover-foreground shadow-md overflow-hidden">
                    <div className="p-2 border-b bg-muted/20 flex items-center gap-1.5">
                      <div className="relative flex-1">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                        <Input
                          placeholder="Search collections..."
                          value={collectionSearch}
                          onChange={(e) => setCollectionSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.stopPropagation();
                              setCollectionsOpen(false);
                            }
                          }}
                          className="h-8 pl-8 pr-7 text-xs bg-background"
                          autoFocus
                        />
                        {collectionSearch && (
                          <button
                            type="button"
                            onClick={() => setCollectionSearch("")}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs cursor-pointer"
                          >
                            ×
                          </button>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setCollectionsOpen(false)}
                        className="h-8 px-2.5 text-xs shrink-0"
                      >
                        Done
                      </Button>
                    </div>

                    <div className="p-1.5 overflow-y-auto max-h-48 space-y-0.5">
                      {filteredCollections.length === 0 ? (
                        <div className="p-3 text-xs text-muted-foreground text-center">
                          {collectionSearch
                            ? "No matching collections"
                            : "No problem collections available"}
                        </div>
                      ) : (
                        filteredCollections.map((col) => {
                          const isSelected = selectedCollectionIds.includes(
                            col.id,
                          );
                          return (
                            <label
                              key={col.id}
                              className={`flex items-center gap-2 px-2.5 py-1.5 text-xs rounded-md cursor-pointer transition-colors select-none ${
                                isSelected
                                  ? "bg-primary/10 text-foreground font-medium"
                                  : "hover:bg-muted/70"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() =>
                                  setSelectedCollectionIds((prev) =>
                                    prev.includes(col.id)
                                      ? prev.filter((id) => id !== col.id)
                                      : [...prev, col.id],
                                  )
                                }
                                className="rounded border-border text-primary"
                              />
                              <span className="truncate flex-1">
                                {col.title}
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="question-count" className="text-xs sm:text-sm">
                  Number of Questions Given Per Student
                </Label>
                <Input
                  id="question-count"
                  type="number"
                  min={1}
                  max={20}
                  value={questionCount}
                  onChange={(e) => setQuestionCount(Number(e.target.value))}
                  className="text-xs sm:text-sm"
                />
              </div>
            </div>
            )}

            {/* Duration & Total Marks */}
            <div
              className={`grid grid-cols-1 ${isLab ? "sm:grid-cols-2" : ""} gap-3 sm:gap-4 border-t pt-3`}
            >
              <div className="space-y-1.5">
                <Label htmlFor="duration" className="text-xs sm:text-sm">
                  Duration (Minutes) *
                </Label>
                <Input
                  id="duration"
                  type="number"
                  min={5}
                  max={360}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  className="text-xs sm:text-sm"
                />
              </div>

              {isLab && (
                <div className="space-y-1.5">
                  <Label htmlFor="total-marks" className="text-xs sm:text-sm">
                    Total Marks
                  </Label>
                  <Input
                    id="total-marks"
                    type="number"
                    min={1}
                    max={1000}
                    value={totalMarks}
                    onChange={(e) => setTotalMarks(Number(e.target.value))}
                    className="text-xs sm:text-sm"
                  />
                </div>
              )}
            </div>

            {/* Assessment Schedule Window */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 border-t pt-3">
              <div className="space-y-1.5">
                <Label
                  htmlFor="start-time"
                  className="text-xs sm:text-sm font-medium"
                >
                  Start Date & Time *
                </Label>
                <Input
                  id="start-time"
                  type="datetime-local"
                  value={startTimeInput}
                  onChange={(e) => setStartTimeInput(e.target.value)}
                  className="text-xs sm:text-sm"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label
                  htmlFor="end-time"
                  className="text-xs sm:text-sm font-medium"
                >
                  End Date & Time *
                </Label>
                <Input
                  id="end-time"
                  type="datetime-local"
                  value={endTimeInput}
                  onChange={(e) => setEndTimeInput(e.target.value)}
                  className="text-xs sm:text-sm"
                  required
                />
              </div>
            </div>

            {/* ShieldIt Extension Proctoring Toggle */}
            <div className="border-t pt-3">
              <div className="flex flex-row items-center justify-between gap-4 rounded-lg border p-3.5 sm:p-4 shadow-xs">
                <div className="space-y-0.5">
                  <Label
                    htmlFor="require-shieldit"
                    className="text-xs sm:text-sm font-semibold flex items-center gap-2 cursor-pointer"
                  >
                    <ShieldCheck className="h-4 w-4 sm:h-5 sm:w-5 text-primary shrink-0" />
                    Require ShieldIt Extension Proctoring
                  </Label>
                  <p className="text-[11px] sm:text-xs text-muted-foreground">
                    Enforces secure environment: pauses unauthorized
                    extensions/AI assistants, detects secondary monitors, and
                    monitors tab focus.
                  </p>
                </div>
                <Switch
                  id="require-shieldit"
                  checked={requireShieldIt}
                  onCheckedChange={setRequireShieldIt}
                />
              </div>
            </div>

            {/* Section & Faculty Assignment Matrix */}
            {(() => {
              const MAX_VISIBLE_UNSELECTED_GROUPS = 12;
              const selectedGroupIds = new Set(
                groupAssignments.map((a) => a.groupId),
              );
              const selectedGroups = availableGroups.filter((g) =>
                selectedGroupIds.has(g.id),
              );
              const normalizedGroupSearch = groupSearch.trim().toLowerCase();
              const matchingUnselectedGroups = availableGroups.filter(
                (g) =>
                  !selectedGroupIds.has(g.id) &&
                  (!normalizedGroupSearch ||
                    g.name.toLowerCase().includes(normalizedGroupSearch) ||
                    (g.description &&
                      g.description
                        .toLowerCase()
                        .includes(normalizedGroupSearch))),
              );
              const visibleUnselectedGroups = matchingUnselectedGroups.slice(
                0,
                MAX_VISIBLE_UNSELECTED_GROUPS,
              );
              const orderedGroups = [
                ...selectedGroups,
                ...visibleUnselectedGroups,
              ];

              return (
                <div className="space-y-2.5 pt-3 border-t">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <Label className="text-xs sm:text-sm font-medium">
                        Section & Faculty Assignments *
                      </Label>
                      <p className="text-[11px] text-muted-foreground">
                        Select student sections and assign faculty members to
                        manage scheduling and submissions.
                      </p>
                    </div>
                    {selectedGroups.length > 0 && (
                      <Badge
                        variant="secondary"
                        className="text-[11px] font-normal shrink-0"
                      >
                        {selectedGroups.length} selected
                      </Badge>
                    )}
                  </div>

                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                    <Input
                      placeholder="Search groups or sections..."
                      value={groupSearch}
                      onChange={(e) => setGroupSearch(e.target.value)}
                      className="h-8 pl-8 pr-7 text-xs sm:text-sm bg-background"
                    />
                    {groupSearch && (
                      <button
                        type="button"
                        onClick={() => setGroupSearch("")}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs cursor-pointer"
                        aria-label="Clear group search"
                      >
                        ×
                      </button>
                    )}
                  </div>

                  <div className="space-y-2.5 sm:space-y-3">
                    {orderedGroups.length === 0 ? (
                      <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                        {groupSearch
                          ? "No matching groups found."
                          : "No student groups available."}
                      </div>
                    ) : (
                      orderedGroups.map((group) => {
                        const assignment = groupAssignments.find(
                          (a) => a.groupId === group.id,
                        );
                        const isSelected = Boolean(assignment);
                        const facultyQuery = (
                          facultySearchByGroup[group.id] ?? ""
                        )
                          .trim()
                          .toLowerCase();
                        const assignedIds = new Set(
                          assignment?.facultyIds ?? [],
                        );
                        const filteredFaculty = availableFaculty
                          .filter(
                            (f) =>
                              !facultyQuery ||
                              f.name?.toLowerCase().includes(facultyQuery) ||
                              f.email?.toLowerCase().includes(facultyQuery) ||
                              f.username?.toLowerCase().includes(facultyQuery),
                          )
                          .sort((a, b) => {
                            const aAssigned = assignedIds.has(a.id) ? 0 : 1;
                            const bAssigned = assignedIds.has(b.id) ? 0 : 1;
                            return aAssigned - bAssigned;
                          });

                        return (
                          <div
                            key={group.id}
                            className={`border rounded-lg p-3 transition-colors ${
                              isSelected
                                ? "border-primary/50 bg-primary/5"
                                : "border-border bg-card"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex items-center gap-2 cursor-pointer font-medium text-xs sm:text-sm min-w-0">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => toggleGroup(group.id)}
                                  className="rounded border-border text-primary"
                                />
                                <span className="truncate">{group.name}</span>
                              </label>
                              {isSelected && (
                                <span className="text-[11px] text-muted-foreground shrink-0">
                                  {assignedIds.size} faculty assigned
                                </span>
                              )}
                            </div>

                            {/* Faculty checkboxes when section selected */}
                            {isSelected && (
                              <div className="mt-3 pt-2.5 border-t border-border/60 pl-2 sm:pl-6 space-y-2">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                  <div className="text-[11px] font-medium text-muted-foreground">
                                    Assign Faculty to {group.name}:
                                  </div>
                                  {availableFaculty.length > 6 && (
                                    <div className="relative w-full sm:w-52">
                                      <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground pointer-events-none" />
                                      <Input
                                        placeholder="Search faculty..."
                                        value={
                                          facultySearchByGroup[group.id] ?? ""
                                        }
                                        onChange={(e) =>
                                          setFacultySearchByGroup((prev) => ({
                                            ...prev,
                                            [group.id]: e.target.value,
                                          }))
                                        }
                                        className="h-7 pl-7 pr-6 text-xs bg-background"
                                      />
                                      {facultySearchByGroup[group.id] && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setFacultySearchByGroup((prev) => ({
                                              ...prev,
                                              [group.id]: "",
                                            }))
                                          }
                                          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs cursor-pointer"
                                          aria-label="Clear faculty search"
                                        >
                                          ×
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>

                                {filteredFaculty.length === 0 ? (
                                  <p className="text-xs text-muted-foreground py-1">
                                    No matching faculty found.
                                  </p>
                                ) : (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto">
                                    {filteredFaculty.map((f) => {
                                      const isAssigned = assignedIds.has(f.id);
                                      return (
                                        <label
                                          key={f.id}
                                          className="flex items-center gap-1.5 text-xs text-foreground cursor-pointer"
                                        >
                                          <input
                                            type="checkbox"
                                            checked={isAssigned}
                                            onChange={() =>
                                              setFacultyForGroup(group.id, f.id)
                                            }
                                            className="rounded border-border text-primary"
                                          />
                                          <span className="truncate">
                                            {f.name}
                                          </span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  {matchingUnselectedGroups.length >
                    MAX_VISIBLE_UNSELECTED_GROUPS && (
                    <p className="text-[11px] text-muted-foreground">
                      Showing {MAX_VISIBLE_UNSELECTED_GROUPS} of{" "}
                      {matchingUnselectedGroups.length} remaining groups — use
                      search above to find more.
                    </p>
                  )}
                </div>
              );
            })()}

            {/* Individual Students Assignment (External Assessments Only) */}
            {isExternal &&
              (() => {
                const selectedStudentIds = new Set(
                  individualAssignments.map((a) => a.studentId),
                );
                const normalizedStudentQuery = studentSearch
                  .trim()
                  .toLowerCase();
                const matchingStudents = availableStudents
                  .filter(
                    (s) =>
                      !selectedStudentIds.has(s.id) &&
                      (!normalizedStudentQuery ||
                        s.name?.toLowerCase().includes(normalizedStudentQuery) ||
                        s.username
                          ?.toLowerCase()
                          .includes(normalizedStudentQuery) ||
                        s.email
                          ?.toLowerCase()
                          .includes(normalizedStudentQuery) ||
                        s.branch
                          ?.toLowerCase()
                          .includes(normalizedStudentQuery) ||
                        s.section
                          ?.toLowerCase()
                          .includes(normalizedStudentQuery)),
                  )
                  .slice(0, 10);

                return (
                  <div className="space-y-3 pt-3 border-t">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div>
                        <Label className="text-xs sm:text-sm font-medium flex items-center gap-1.5">
                          <UserPlus className="h-3.5 w-3.5 text-amber-500" />
                          Individual Students (Optional)
                        </Label>
                        <p className="text-[11px] text-muted-foreground">
                          Add single students instead of (or in addition to)
                          entire groups and assign their faculty for attendance
                          and reports.
                        </p>
                      </div>
                      {individualAssignments.length > 0 && (
                        <Badge
                          variant="secondary"
                          className="text-[11px] font-normal shrink-0 w-fit"
                        >
                          {individualAssignments.length} student
                          {individualAssignments.length !== 1 ? "s" : ""} added
                        </Badge>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="relative">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                        <Input
                          placeholder="Search student by name, roll no, or email..."
                          value={studentSearch}
                          onChange={(e) => setStudentSearch(e.target.value)}
                          className="h-8 pl-8 pr-7 text-xs bg-background"
                        />
                        {studentSearch && (
                          <button
                            type="button"
                            onClick={() => setStudentSearch("")}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs cursor-pointer"
                            aria-label="Clear student search"
                          >
                            ×
                          </button>
                        )}
                      </div>

                      <Select
                        value={defaultIndividualFacultyId || "__none__"}
                        onValueChange={(val) => {
                          const nextFacultyId =
                            val === "__none__" ? "" : val;
                          setDefaultIndividualFacultyId(nextFacultyId);
                          if (nextFacultyId && individualAssignments.length > 0) {
                            setIndividualAssignments((prev) =>
                              prev.map((item) => ({
                                ...item,
                                facultyId: item.facultyId || nextFacultyId,
                              })),
                            );
                          }
                        }}
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue placeholder="Default faculty for added students..." />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__" className="text-xs">
                            No default faculty
                          </SelectItem>
                          {availableFaculty.map((f) => (
                            <SelectItem
                              key={f.id}
                              value={f.id}
                              className="text-xs"
                            >
                              {f.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Selected Individual Students */}
                    {individualAssignments.length > 0 && (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                        {individualAssignments.map((entry) => {
                          const student = availableStudents.find(
                            (s) => s.id === entry.studentId,
                          );
                          return (
                            <div
                              key={entry.studentId}
                              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-2"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-medium text-foreground truncate">
                                  {student?.name || entry.studentId}
                                  {student?.username ? (
                                    <span className="ml-1.5 font-mono text-[11px] text-muted-foreground">
                                      ({student.username.toUpperCase()})
                                    </span>
                                  ) : null}
                                </p>
                                {student?.email && (
                                  <p className="text-[11px] text-muted-foreground truncate">
                                    {student.email}
                                    {student.branch
                                      ? ` • ${student.branch}${student.section ? `-${student.section}` : ""}`
                                      : ""}
                                  </p>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <Select
                                  value={entry.facultyId || "__none__"}
                                  onValueChange={(val) => {
                                    const facultyId =
                                      val === "__none__" ? null : val;
                                    setIndividualAssignments((prev) =>
                                      prev.map((a) =>
                                        a.studentId === entry.studentId
                                          ? { ...a, facultyId }
                                          : a,
                                      ),
                                    );
                                  }}
                                >
                                  <SelectTrigger className="h-7 w-44 text-[11px] bg-background">
                                    <SelectValue placeholder="Assign Faculty..." />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem
                                      value="__none__"
                                      className="text-xs"
                                    >
                                      No Faculty Assigned
                                    </SelectItem>
                                    {availableFaculty.map((f) => (
                                      <SelectItem
                                        key={f.id}
                                        value={f.id}
                                        className="text-xs"
                                      >
                                        {f.name}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                  onClick={() =>
                                    setIndividualAssignments((prev) =>
                                      prev.filter(
                                        (a) => a.studentId !== entry.studentId,
                                      ),
                                    )
                                  }
                                  title="Remove student"
                                >
                                  ×
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Searchable Picker for Adding Single Students */}
                    {(studentSearch.trim().length > 0 ||
                      individualAssignments.length === 0) && (
                      <div className="rounded-md border bg-muted/20 p-1.5 max-h-40 overflow-y-auto space-y-1">
                        {matchingStudents.length === 0 ? (
                          <p className="text-xs text-muted-foreground text-center py-2">
                            {studentSearch
                              ? "No matching students found."
                              : "Type a name or roll number above to find students."}
                          </p>
                        ) : (
                          matchingStudents.map((student) => (
                            <button
                              key={student.id}
                              type="button"
                              onClick={() => {
                                setIndividualAssignments((prev) => [
                                  ...prev,
                                  {
                                    studentId: student.id,
                                    facultyId:
                                      defaultIndividualFacultyId || null,
                                  },
                                ]);
                              }}
                              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded hover:bg-muted text-left text-xs transition-colors cursor-pointer"
                            >
                              <div className="min-w-0 flex-1">
                                <span className="font-medium text-foreground">
                                  {student.name}
                                </span>
                                {student.username && (
                                  <span className="ml-1.5 font-mono text-[11px] text-muted-foreground">
                                    {student.username.toUpperCase()}
                                  </span>
                                )}
                                <span className="ml-2 text-[11px] text-muted-foreground">
                                  {student.branch || ""}
                                  {student.section ? `-${student.section}` : ""}
                                </span>
                              </div>
                              <span className="text-[11px] font-medium text-primary shrink-0">
                                + Add
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
          </div>

          {/* Fixed Bottom Footer (pinned at bottom, clean bar, never overlapped) */}
          <DialogFooter className="px-4 sm:px-6 py-3.5 border-t border-border bg-muted/40 shrink-0 flex items-center justify-end gap-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={submitting}
              className="text-xs sm:text-sm h-9 px-4"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                submitting || (!isLab && Boolean(unsupportedLegacyStrategy))
              }
              className="gap-1.5 text-xs sm:text-sm h-9 px-4 font-medium"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {initial
                ? "Save Changes"
                : isLab
                  ? "Create Lab Assessment"
                  : `Create ${customMeta?.singularAssessmentLabel || "Assessment"}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─── CUSTOM FOLDER DIALOG (CODING / EXTERNAL CREATE / EDIT) ───────────────────

function CustomFolderDialog({
  open,
  category,
  onClose,
  initial,
  onSaved,
}: {
  open: boolean;
  category: "coding_assessment" | "external_assessment";
  onClose: () => void;
  initial: any | null;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const meta = CUSTOM_FOLDER_META[category];

  useEffect(() => {
    if (initial) {
      setName(initial.name || "");
      setDescription(initial.description || "");
    } else {
      setName("");
      setDescription("");
    }
  }, [initial, open]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("Folder name is required");
      return;
    }

    try {
      setSubmitting(true);
      if (initial) {
        const res =
          category === "external_assessment"
            ? await updateExternalFolder({
                id: initial.id,
                name: name.trim(),
                description: description.trim() || undefined,
              })
            : await updateCodingFolder({
                id: initial.id,
                name: name.trim(),
                description: description.trim() || undefined,
              });
        if (res.success) {
          toast.success("Folder updated successfully");
          onSaved();
          onClose();
        } else {
          toast.error(res.error || "Failed to update folder");
        }
      } else {
        const res =
          category === "external_assessment"
            ? await createExternalFolder({
                name: name.trim(),
                description: description.trim() || undefined,
              })
            : await createCodingFolder({
                name: name.trim(),
                description: description.trim() || undefined,
              });
        if (res.success) {
          toast.success("Folder created successfully");
          onSaved();
          onClose();
        } else {
          toast.error(res.error || "Failed to create folder");
        }
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to save folder");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[95vw] sm:max-w-md flex flex-col p-0 gap-0 overflow-hidden shadow-2xl">
        <DialogHeader className="p-4 sm:p-6 pb-3 border-b shrink-0 bg-background">
          <DialogTitle className="text-base sm:text-lg">
            {initial
              ? `Edit ${meta.folderTypeLabel}`
              : `Create ${meta.folderTypeLabel}`}
          </DialogTitle>
          <DialogDescription className="text-xs sm:text-sm">
            Configure the folder name and description.
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={handleSubmit}
          className="flex flex-col flex-1 min-h-0 overflow-hidden"
        >
          <div className="flex-1 overflow-y-auto min-h-0 space-y-4 px-4 sm:px-6 py-4">
            <div className="space-y-1.5">
              <Label htmlFor="folder-name" className="text-xs sm:text-sm">
                Folder Name *
              </Label>
              <Input
                id="folder-name"
                placeholder={meta.placeholderName}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="text-xs sm:text-sm"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="folder-desc" className="text-xs sm:text-sm">
                Description
              </Label>
              <Textarea
                id="folder-desc"
                placeholder={meta.placeholderDesc}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                className="text-xs sm:text-sm"
              />
            </div>
          </div>

          <DialogFooter className="px-4 sm:px-6 py-3.5 border-t border-border bg-muted/40 shrink-0 flex items-center justify-end gap-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={submitting}
              className="text-xs sm:text-sm h-9 px-4"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={submitting}
              className="gap-1.5 text-xs sm:text-sm h-9 px-4 font-medium"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {initial ? "Save Changes" : "Create Folder"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
