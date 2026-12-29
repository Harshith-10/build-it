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
  ClipboardCheck,
  Clock,
  Code2,
  FileText,
  FlaskConical,
  Globe,
  GraduationCap,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import {
  getFacultyAssessments,
  getFacultyExternalAssessmentViewReport,
  scheduleAssessmentForSection,
} from "@/actions/faculty/assessments";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { AssessmentCategory } from "@/lib/assessments";
import { getMultiPartStrategyParts } from "@/lib/coding-parts";
import { formatLocalDateTime, getLocalTimeZoneName } from "@/lib/date-time";
import { exportExternalAssessmentReportPDF } from "@/lib/export-exam-cdc-pdf";

type FacultyAssessmentItem = Awaited<
  ReturnType<typeof getFacultyAssessments>
>[number];

export type AssessmentTableRow = {
  id: string;
  assessmentId: string;
  title: string;
  description?: string | null;
  assessmentType: string;
  strategyType: string;
  sectionNames: string[];
  groupId: string | null;
  startTime: Date | string | null;
  endTime: Date | string | null;
  status: "Active" | "Upcoming" | "Ended" | "Not Scheduled";
  createdAt: Date | string;
  raw: FacultyAssessmentItem;
  targetGroup?: FacultyAssessmentItem["assignedGroups"][number];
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

function buildFacultyCustomFolders(items: FacultyAssessmentItem[]) {
  const folderMap = new Map<
    string,
    {
      id: string;
      name: string;
      description?: string | null;
      assessments: FacultyAssessmentItem[];
      activeCount: number;
    }
  >();

  items.forEach((item) => {
    const fId = item.labId || "unassigned";
    const folderName = item.lab?.name || "General";
    const folderDesc =
      (item.lab as any)?.description || item.description || null;

    if (!folderMap.has(fId)) {
      folderMap.set(fId, {
        id: fId,
        name: folderName,
        description: folderDesc,
        assessments: [],
        activeCount: 0,
      });
    }
    const entry = folderMap.get(fId)!;
    entry.assessments.push(item);
    const hasActive = item.assignedGroups.some(
      (g) => g.slotStatus === "active",
    );
    if (hasActive) entry.activeCount++;
  });

  return Array.from(folderMap.values());
}

export function FacultyAssessmentsManager({
  canManageAttendance = true,
  folderId,
  initialCategory = "lab_assessment",
  initialAssessments,
}: {
  canManageAttendance?: boolean;
  folderId?: string;
  initialCategory?: AssessmentCategory;
  initialAssessments?: FacultyAssessmentItem[];
}) {
  const router = useRouter();
  const hasInitialAssessments = initialAssessments !== undefined;
  const [assessments, setAssessments] = useState<FacultyAssessmentItem[]>(
    initialAssessments ?? [],
  );
  const [loading, setLoading] = useState(!hasInitialAssessments);
  const [hasLoaded, setHasLoaded] = useState(hasInitialAssessments);
  const [selectedCategory, setSelectedCategory] =
    useState<AssessmentCategory>(initialCategory);
  const selectedLabId =
    folderId && selectedCategory === "lab_assessment" ? folderId : null;
  const selectedCustomFolderId =
    folderId && selectedCategory !== "lab_assessment" ? folderId : null;
  const [selectedSectionFilter, setSelectedSectionFilter] =
    useState<string>("all");

  // TanStack Table State
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const [globalFilter, setGlobalFilter] = useState("");

  // Schedule Modal state
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [schedulingTarget, setSchedulingTarget] = useState<{
    assessment: FacultyAssessmentItem;
    group: FacultyAssessmentItem["assignedGroups"][number];
  } | null>(null);
  const [startTimeInput, setStartTimeInput] = useState("");
  const [endTimeInput, setEndTimeInput] = useState("");
  const [pinInput, setPinInput] = useState("");
  const [submittingSchedule, setSubmittingSchedule] = useState(false);

  useEffect(() => {
    setSelectedCategory(initialCategory);
  }, [initialCategory]);

  useEffect(() => {
    if (!hasInitialAssessments) {
      loadAssessments();
    }
  }, []);

  async function loadAssessments() {
    try {
      setLoading(true);
      const data = await getFacultyAssessments();
      setAssessments(data);
      setHasLoaded(true);
    } catch (err) {
      console.error(err);
      toast.error("Failed to load assigned assessments");
    } finally {
      setLoading(false);
    }
  }

  async function handleViewReport(assessmentId: string) {
    const toastId = toast.loading("Generating PDF report...");
    try {
      const res = await getFacultyExternalAssessmentViewReport(assessmentId);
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

  // Filter assessments by category
  const labAssessments = useMemo(
    () => assessments.filter((a) => a.assessmentType === "lab_assessment"),
    [assessments],
  );

  const codingAssessments = useMemo(
    () => assessments.filter((a) => a.assessmentType === "coding_assessment"),
    [assessments],
  );

  const externalAssessments = useMemo(
    () => assessments.filter((a) => a.assessmentType === "external_assessment"),
    [assessments],
  );

  // Unique lab subject folders
  const labFolders = useMemo(() => {
    const labMap = new Map<
      string,
      {
        id: string;
        name: string;
        code?: string | null;
        description?: string | null;
        assessments: FacultyAssessmentItem[];
        activeCount: number;
      }
    >();

    labAssessments.forEach((item) => {
      const labId = item.labId || "unassigned";
      const labName = item.lab?.name || "General Lab Assessments";
      const labCode = item.lab?.code || null;
      const labDesc =
        (item.lab as any)?.description || item.description || null;

      if (!labMap.has(labId)) {
        labMap.set(labId, {
          id: labId,
          name: labName,
          code: labCode,
          description: labDesc,
          assessments: [],
          activeCount: 0,
        });
      }
      const entry = labMap.get(labId)!;
      entry.assessments.push(item);
      const hasActive = item.assignedGroups.some(
        (g) => g.slotStatus === "active",
      );
      if (hasActive) entry.activeCount++;
    });

    return Array.from(labMap.values());
  }, [labAssessments]);

  const selectedLab = useMemo(() => {
    if (!selectedLabId) return null;
    return labFolders.find((f) => f.id === selectedLabId) || null;
  }, [selectedLabId, labFolders]);

  // Unique coding & external assessment folders
  const codingFolders = useMemo(
    () => buildFacultyCustomFolders(codingAssessments),
    [codingAssessments],
  );

  const externalFolders = useMemo(
    () => buildFacultyCustomFolders(externalAssessments),
    [externalAssessments],
  );

  const displayedRawAssessments = useMemo(() => {
    if (selectedCategory === "lab_assessment") {
      return selectedLabId
        ? labAssessments.filter(
            (a) => (a.labId || "unassigned") === selectedLabId,
          )
        : [];
    }
    const items =
      selectedCategory === "external_assessment"
        ? externalAssessments
        : codingAssessments;
    return selectedCustomFolderId
      ? items.filter(
          (a) => (a.labId || "unassigned") === selectedCustomFolderId,
        )
      : [];
  }, [
    selectedCategory,
    selectedLabId,
    selectedCustomFolderId,
    labAssessments,
    codingAssessments,
    externalAssessments,
  ]);

  // Available sections within current view for filtering
  const availableSectionsInView = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of displayedRawAssessments) {
      for (const g of item.assignedGroups || []) {
        map.set(g.groupId, g.groupName);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [displayedRawAssessments]);

  // Transform into table data
  // When all sections are selected, display 1 consolidated row per assessment with section badges.
  // When a specific section is filtered, display only that section's row.
  const tableData = useMemo<AssessmentTableRow[]>(() => {
    const rows: AssessmentTableRow[] = [];

    for (const item of displayedRawAssessments) {
      const groups = item.assignedGroups ?? [];

      if (selectedSectionFilter === "all") {
        // EXACTLY 1 consolidated row per assessment
        const activeGroup = groups.find((g) => g.slotStatus === "active");
        const upcomingGroup = groups.find((g) => g.slotStatus === "upcoming");
        const firstWithTime = groups.find((g) => g.startTime);
        const repGroup =
          activeGroup || upcomingGroup || firstWithTime || groups[0];

        let status: AssessmentTableRow["status"] = "Not Scheduled";
        if (activeGroup) {
          status = "Active";
        } else if (upcomingGroup) {
          status = "Upcoming";
        } else if (
          groups.length > 0 &&
          groups.every((g) => g.slotStatus === "ended")
        ) {
          status = "Ended";
        } else if (repGroup?.startTime && repGroup?.endTime) {
          const now = new Date();
          const start = new Date(repGroup.startTime);
          const end = new Date(repGroup.endTime);
          if (now >= start && now <= end) status = "Active";
          else if (now > end) status = "Ended";
          else status = "Upcoming";
        } else if (item.startTime && item.endTime) {
          const now = new Date();
          const start = new Date(item.startTime);
          const end = new Date(item.endTime);
          if (now >= start && now <= end) status = "Active";
          else if (now > end) status = "Ended";
          else status = "Upcoming";
        }

        const sectionNames = groups.map((g) => g.groupName);
        const multiParts = getMultiPartStrategyParts(
          item.strategyType,
          item.strategyConfig,
        );

        rows.push({
          id: item.id,
          assessmentId: item.id,
          title: item.title,
          description: item.description,
          assessmentType: item.assessmentType,
          strategyType: multiParts
            ? `${multiParts.length} ${multiParts.length === 1 ? "Part" : "Parts"}`
            : "Random N",
          sectionNames,
          groupId: null,
          startTime: repGroup?.startTime || item.startTime || null,
          endTime: repGroup?.endTime || item.endTime || null,
          status,
          createdAt: item.createdAt,
          raw: item,
          targetGroup: repGroup,
        });
      } else {
        // Filtered to a specific section: show assessment if it belongs to this section
        const matchingGroup = groups.find(
          (g) => g.groupId === selectedSectionFilter,
        );
        if (!matchingGroup) continue;

        let status: AssessmentTableRow["status"] = "Not Scheduled";
        if (matchingGroup.slotStatus === "active") {
          status = "Active";
        } else if (matchingGroup.slotStatus === "upcoming") {
          status = "Upcoming";
        } else if (matchingGroup.slotStatus === "ended") {
          status = "Ended";
        } else if (matchingGroup.startTime && matchingGroup.endTime) {
          const now = new Date();
          const start = new Date(matchingGroup.startTime);
          const end = new Date(matchingGroup.endTime);
          if (now >= start && now <= end) status = "Active";
          else if (now > end) status = "Ended";
          else status = "Upcoming";
        }

        const multiParts = getMultiPartStrategyParts(
          item.strategyType,
          item.strategyConfig,
        );

        rows.push({
          id: `${item.id}-${matchingGroup.groupId}`,
          assessmentId: item.id,
          title: item.title,
          description: item.description,
          assessmentType: item.assessmentType,
          strategyType: multiParts
            ? `${multiParts.length} ${multiParts.length === 1 ? "Part" : "Parts"}`
            : "Random N",
          sectionNames: [matchingGroup.groupName],
          groupId: matchingGroup.groupId,
          startTime: matchingGroup.startTime ?? null,
          endTime: matchingGroup.endTime ?? null,
          status,
          createdAt: item.createdAt,
          raw: item,
          targetGroup: matchingGroup,
        });
      }
    }

    return rows;
  }, [displayedRawAssessments, selectedSectionFilter]);

  function openScheduleDialog(
    assessment: FacultyAssessmentItem,
    group?: FacultyAssessmentItem["assignedGroups"][number],
  ) {
    const targetGroup = group || assessment.assignedGroups[0];
    if (!targetGroup) {
      toast.error("No section assigned to schedule");
      return;
    }

    setSchedulingTarget({ assessment, group: targetGroup });

    const toInputFormat = (d: Date | null | undefined) => {
      if (!d) return "";
      const date = new Date(d);
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
        date.getDate(),
      )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
    };

    setStartTimeInput(toInputFormat(targetGroup.startTime));
    setEndTimeInput(toInputFormat(targetGroup.endTime));
    setPinInput(targetGroup.pin || "");
    setScheduleOpen(true);
  }

  async function handleSaveSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!schedulingTarget) return;

    if (!startTimeInput || !endTimeInput) {
      toast.error("Please provide both start and end time");
      return;
    }

    const startDate = new Date(startTimeInput);
    const endDate = new Date(endTimeInput);
    if (endDate <= startDate) {
      toast.error(
        "End date and time must be strictly after Start date and time",
      );
      return;
    }

    try {
      setSubmittingSchedule(true);
      const res = await scheduleAssessmentForSection({
        assessmentId: schedulingTarget.assessment.id,
        groupId: schedulingTarget.group.groupId,
        startTime: startDate.toISOString(),
        endTime: endDate.toISOString(),
        pin: pinInput.trim() || null,
      });

      if (res.success) {
        toast.success(
          `Schedule updated for ${schedulingTarget.group.groupName}`,
        );
        setScheduleOpen(false);
        loadAssessments();
      } else {
        toast.error(res.error || "Failed to update schedule");
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to update schedule");
    } finally {
      setSubmittingSchedule(false);
    }
  }

  // Table Columns definition matching the screenshot
  const columns = useMemo<ColumnDef<AssessmentTableRow>[]>(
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
        accessorKey: "sectionNames",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Section" />
        ),
        cell: ({ row }) => {
          const names: string[] = row.original.sectionNames || [];
          if (names.length === 0) {
            return (
              <span className="text-xs text-muted-foreground italic">
                All Sections
              </span>
            );
          }
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              {names.map((name) => (
                <Badge
                  key={name}
                  variant="outline"
                  className="font-mono text-xs px-2 py-0.5 font-normal"
                >
                  {name}
                </Badge>
              ))}
            </div>
          );
        },
        enableSorting: false,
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
          const targetGroup = row.original.targetGroup;
          const groupId = row.original.groupId;
          const activeFolderId = folderId || item.labId || "unassigned";
          const groupQuery = groupId
            ? `?groupId=${encodeURIComponent(groupId)}`
            : "";
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="h-8 w-8 p-0">
                  <span className="sr-only">Open menu</span>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canManageAttendance && (
                  <DropdownMenuItem asChild>
                    <Link
                      href={`/faculty/assessments/${activeFolderId}/${item.id}/attendance${groupQuery}`}
                    >
                      <ClipboardCheck className="w-4 h-4 mr-2" />
                      Attendance
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <Link
                    href={`/faculty/assessments/${activeFolderId}/${item.id}/submissions${groupQuery}`}
                  >
                    <Users className="w-4 h-4 mr-2" />
                    Submissions
                  </Link>
                </DropdownMenuItem>
                {item.assessmentType === "external_assessment" ? (
                  <DropdownMenuItem onClick={() => handleViewReport(item.id)}>
                    <FileText className="w-4 h-4 mr-2" />
                    View Report
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    onClick={() => openScheduleDialog(item, targetGroup)}
                  >
                    <Clock className="w-4 h-4 mr-2" />
                    Schedule Window
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ],
    [canManageAttendance, folderId],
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

  // ─── MAIN ASSESSMENTS ROOT / LAB CARDS & TABLE VIEW ───────────────────────
  return (
    <div className="flex flex-1 flex-col gap-5 min-h-0 h-full w-full">
      {/* ─── 1. TOP CATEGORY SWITCHER ────────────────────────────────────── */}
      <div className="flex items-center justify-between pb-1">
        <div className="flex items-center gap-1.5 p-1 bg-muted/50 rounded-lg border w-fit">
          <button
            type="button"
            onClick={() => {
              setSelectedSectionFilter("all");
              if (folderId) {
                router.push("/faculty/assessments");
              } else {
                setSelectedCategory("lab_assessment");
                router.replace("/faculty/assessments");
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
              {loading && !hasLoaded ? "-" : labFolders.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedSectionFilter("all");
              if (folderId) {
                router.push("/faculty/assessments?category=coding_assessment");
              } else {
                setSelectedCategory("coding_assessment");
                router.replace(
                  "/faculty/assessments?category=coding_assessment",
                );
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
              {loading && !hasLoaded ? "-" : codingFolders.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedSectionFilter("all");
              if (folderId) {
                router.push(
                  "/faculty/assessments?category=external_assessment",
                );
              } else {
                setSelectedCategory("external_assessment");
                router.replace(
                  "/faculty/assessments?category=external_assessment",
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
              {loading && !hasLoaded ? "-" : externalFolders.length}
            </span>
          </button>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={loadAssessments}
          disabled={loading}
          className="gap-1.5 h-8 text-xs"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
          />
          Refresh
        </Button>
      </div>

      {/* ─── 2. LAB CARDS GRID (ROOT VIEW) ─────────────────────────────────── */}
      {selectedCategory === "lab_assessment" && !selectedLabId && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              {loading && !hasLoaded
                ? "Loading lab subjects..."
                : `${labFolders.length} lab subject${labFolders.length !== 1 ? "s" : ""} • ${labAssessments.length} assessment${labAssessments.length !== 1 ? "s" : ""}`}
            </p>
          </div>

          {loading && !hasLoaded ? (
            <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-lg border border-dashed bg-muted/20">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground mb-2" />
              <p className="text-sm text-muted-foreground">
                Loading lab assessments...
              </p>
            </div>
          ) : labFolders.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-lg border border-dashed bg-muted/20">
              <FlaskConical className="h-8 w-8 text-muted-foreground/60 mb-2" />
              <p className="text-sm font-medium text-foreground">
                No lab assessments assigned
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                You have not been assigned to any lab assessments yet.
              </p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {labFolders.map((lab) => (
                <Link
                  key={lab.id}
                  href={`/faculty/assessments/${lab.id}${lab.id === "unassigned" ? "?category=lab_assessment" : ""}`}
                  className="border rounded-lg p-4 flex flex-col gap-3 hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors cursor-pointer min-w-0 bg-card"
                >
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <FlaskConical className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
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
                      {lab.assessments.length} assessment
                      {lab.assessments.length !== 1 ? "s" : ""}
                    </span>
                    {lab.activeCount > 0 ? (
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                        {lab.activeCount} active now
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

      {/* ─── CODING & EXTERNAL ASSESSMENT FOLDERS GRID (FACULTY ROOT VIEW) ─ */}
      {selectedCategory !== "lab_assessment" &&
        !selectedCustomFolderId &&
        (() => {
          const isExternal = selectedCategory === "external_assessment";
          const activeFolders = isExternal ? externalFolders : codingFolders;
          const activeAssessments = isExternal
            ? externalAssessments
            : codingAssessments;

          return (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <p className="text-xs text-muted-foreground">
                  {loading && !hasLoaded
                    ? "Loading folders..."
                    : `${activeFolders.length} folder${activeFolders.length !== 1 ? "s" : ""} • ${activeAssessments.length} assessment${activeAssessments.length !== 1 ? "s" : ""}`}
                </p>
              </div>

              {loading && !hasLoaded ? (
                <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-lg border border-dashed bg-muted/20">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground mb-2" />
                  <p className="text-sm text-muted-foreground">
                    Loading {isExternal ? "external" : "coding"} assessments...
                  </p>
                </div>
              ) : activeFolders.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-lg border border-dashed bg-muted/20">
                  {isExternal ? (
                    <Globe className="h-8 w-8 text-muted-foreground/60 mb-2" />
                  ) : (
                    <Code2 className="h-8 w-8 text-muted-foreground/60 mb-2" />
                  )}
                  <p className="text-sm font-medium text-foreground">
                    No {isExternal ? "external" : "coding"} assessments assigned
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    You have not been assigned to any{" "}
                    {isExternal ? "external" : "coding"} assessment sections
                    yet.
                  </p>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {activeFolders.map((folder) => (
                    <Link
                      key={folder.id}
                      href={`/faculty/assessments/${folder.id}${folder.id === "unassigned" ? `?category=${selectedCategory}` : ""}`}
                      className="border rounded-lg p-4 flex flex-col gap-3 hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors cursor-pointer min-w-0 bg-card"
                    >
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <div
                            className={`p-2 rounded-md shrink-0 mt-0.5 ${
                              isExternal
                                ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                                : "bg-cyan-500/10 text-cyan-600 dark:text-cyan-400"
                            }`}
                          >
                            {isExternal ? (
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
                      </div>

                      <div className="flex items-center justify-between mt-auto pt-2 border-t text-xs text-muted-foreground">
                        <span>
                          {folder.assessments.length} assessment
                          {folder.assessments.length !== 1 ? "s" : ""}
                        </span>
                        {folder.activeCount > 0 ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                            {folder.activeCount} active now
                          </span>
                        ) : (
                          <span>Open Folder &rarr;</span>
                        )}
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

      {/* ─── 3. INSIDE FOLDER: DATA TABLE VIEW ──────────────────────────────── */}
      {((selectedCategory !== "lab_assessment" && selectedCustomFolderId) ||
        (selectedCategory === "lab_assessment" && selectedLabId)) && (
        <div className="flex flex-1 flex-col gap-4 min-h-0 h-full w-full">
          {/* Table Toolbar: Search, Section Filter & View Options */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 flex-1 max-w-lg">
              <div className="relative flex-1 max-w-sm">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search assessments..."
                  value={globalFilter ?? ""}
                  onChange={(e) => setGlobalFilter(e.target.value)}
                  className="pl-8 h-9 text-xs sm:text-sm"
                />
              </div>
              {availableSectionsInView.length > 1 && (
                <Select
                  value={selectedSectionFilter}
                  onValueChange={(val) => setSelectedSectionFilter(val)}
                >
                  <SelectTrigger className="h-9 w-44 text-xs">
                    <SelectValue placeholder="All Sections" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      All Sections ({availableSectionsInView.length})
                    </SelectItem>
                    {availableSectionsInView.map((sec) => (
                      <SelectItem key={sec.id} value={sec.id}>
                        {sec.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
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
                {loading ? (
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
                            ? `No assessments assigned in ${selectedLab?.name || "this lab"} yet.`
                            : selectedCategory === "external_assessment"
                              ? "No external assessments assigned yet."
                              : "No coding assessments assigned yet."}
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

      {/* ─── SCHEDULE WINDOW MODAL ────────────────────────────────────────────── */}
      <Dialog open={scheduleOpen} onOpenChange={setScheduleOpen}>
        <DialogContent className="w-[95vw] sm:max-w-md p-0 gap-0 overflow-hidden shadow-2xl">
          <DialogHeader className="p-4 sm:p-6 pb-3 border-b shrink-0 bg-background">
            <DialogTitle className="flex items-center gap-2 text-base font-semibold">
              <Clock className="h-4 w-4 text-primary" />
              Schedule Assessment Window
            </DialogTitle>
            <DialogDescription className="text-xs sm:text-sm">
              Set the active start and end time window for{" "}
              <span className="font-medium text-foreground">
                {schedulingTarget?.group.groupName}
              </span>
              .
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveSchedule} className="flex flex-col">
            <div className="space-y-4 px-4 sm:px-6 py-4">
              {schedulingTarget &&
                schedulingTarget.assessment.assignedGroups.length > 1 && (
                  <div className="space-y-1.5">
                    <Label className="text-xs sm:text-sm">
                      Student Section
                    </Label>
                    <Select
                      value={schedulingTarget.group.groupId}
                      onValueChange={(selectedGroupId) => {
                        const newGroup =
                          schedulingTarget.assessment.assignedGroups.find(
                            (g) => g.groupId === selectedGroupId,
                          );
                        if (newGroup) {
                          setSchedulingTarget({
                            assessment: schedulingTarget.assessment,
                            group: newGroup,
                          });
                          const toInputFormat = (
                            d: Date | null | undefined,
                          ) => {
                            if (!d) return "";
                            const date = new Date(d);
                            const pad = (n: number) =>
                              String(n).padStart(2, "0");
                            return `${date.getFullYear()}-${pad(
                              date.getMonth() + 1,
                            )}-${pad(date.getDate())}T${pad(
                              date.getHours(),
                            )}:${pad(date.getMinutes())}`;
                          };
                          setStartTimeInput(toInputFormat(newGroup.startTime));
                          setEndTimeInput(toInputFormat(newGroup.endTime));
                          setPinInput(newGroup.pin || "");
                        }
                      }}
                    >
                      <SelectTrigger className="h-9 text-xs sm:text-sm">
                        <SelectValue placeholder="Select section" />
                      </SelectTrigger>
                      <SelectContent>
                        {schedulingTarget.assessment.assignedGroups.map((g) => (
                          <SelectItem key={g.groupId} value={g.groupId}>
                            {g.groupName}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

              <div className="space-y-1.5">
                <Label htmlFor="start-time" className="text-xs sm:text-sm">
                  Start Date & Time <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="start-time"
                  type="datetime-local"
                  value={startTimeInput}
                  onChange={(e) => setStartTimeInput(e.target.value)}
                  className="text-xs sm:text-sm h-9"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="end-time" className="text-xs sm:text-sm">
                  End Date & Time <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="end-time"
                  type="datetime-local"
                  value={endTimeInput}
                  onChange={(e) => setEndTimeInput(e.target.value)}
                  className="text-xs sm:text-sm h-9"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sec-pin" className="text-xs sm:text-sm">
                  Section Access PIN (Optional)
                </Label>
                <Input
                  id="sec-pin"
                  placeholder="e.g. 849201"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  className="text-xs sm:text-sm h-9 font-mono"
                />
                <p className="text-[11px] text-muted-foreground">
                  If set, students must enter this PIN before beginning the
                  assessment.
                </p>
              </div>
            </div>

            <DialogFooter className="px-4 sm:px-6 py-3.5 border-t bg-muted/40 shrink-0 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setScheduleOpen(false)}
                disabled={submittingSchedule}
                className="text-xs sm:text-sm h-9 px-4"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={submittingSchedule}
                className="gap-1.5 text-xs sm:text-sm h-9 px-4 font-medium"
              >
                {submittingSchedule && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
                Save Schedule
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
