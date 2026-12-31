"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ChevronsUpDown,
  Download,
  GraduationCap,
  Loader2,
  LogOut,
  Search,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  deleteAssessmentSubmission,
  getAssessmentSubmissions,
} from "@/actions/faculty/assessments";
import {
  ConfirmResetSessionDialog,
  type ResetSessionTarget,
} from "@/components/confirm-reset-session-dialog";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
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

export type SubmissionRow = Awaited<
  ReturnType<typeof getAssessmentSubmissions>
>[number];

type SortField =
  | "name"
  | "username"
  | "status"
  | "score"
  | "malpractice"
  | "attempted";

type SortDirection = "asc" | "desc";

function SortableColumnHeader({
  title,
  field,
  activeField,
  direction,
  onSort,
}: {
  title: string;
  field: SortField;
  activeField: SortField | null;
  direction: SortDirection;
  onSort: (field: SortField | null, direction: SortDirection) => void;
}) {
  const currentSort = activeField === field ? direction : null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="data-[state=open]:bg-accent -ml-2 h-8 px-2 text-xs font-medium"
        >
          <span>{title}</span>
          {currentSort === "desc" ? (
            <ArrowDown className="h-3.5 w-3.5" />
          ) : currentSort === "asc" ? (
            <ArrowUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronsUpDown className="h-3.5 w-3.5" />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onClick={() => onSort(field, "asc")}>
          <ArrowUp className="h-3.5 w-3.5" />
          Asc
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onSort(field, "desc")}>
          <ArrowDown className="h-3.5 w-3.5" />
          Desc
        </DropdownMenuItem>
        {currentSort && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onSort(null, "desc")}>
              <ChevronsUpDown className="h-3.5 w-3.5" />
              Reset
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface AssessmentSubmissionsViewProps {
  assessmentId: string;
  assessmentTitle: string;
  totalMarks: number;
  backHref: string;
  backLabel: string;
  assignedGroups?: Array<{ groupId: string; groupName: string }>;
  initialGroupId?: string;
}

/**
 * Full-page submissions table for a specific assessment, supporting section
 * filtering (for faculty), search, pagination, CSV export, and attempt resets.
 */
export function AssessmentSubmissionsView({
  assessmentId,
  assessmentTitle,
  totalMarks,
  backHref,
  backLabel,
  assignedGroups = [],
  initialGroupId,
}: AssessmentSubmissionsViewProps) {
  const [submissionsList, setSubmissionsList] = useState<SubmissionRow[]>([]);
  const [loadingSubmissions, setLoadingSubmissions] = useState(true);
  const [sectionFilter, setSectionFilter] = useState(initialGroupId || "all");
  const [subSearchQuery, setSubSearchQuery] = useState("");
  const [subPage, setSubPage] = useState(1);
  const [subPageSize, setSubPageSize] = useState(10);
  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [deleteSubTargetId, setDeleteSubTargetId] = useState<string | null>(
    null,
  );
  const [deletingSub, setDeletingSub] = useState(false);
  const [resetTarget, setResetTarget] = useState<ResetSessionTarget | null>(
    null,
  );

  const loadSubmissions = useCallback(
    async (groupId: string) => {
      setLoadingSubmissions(true);
      try {
        const data = await getAssessmentSubmissions({
          assessmentId,
          groupId: groupId === "all" ? undefined : groupId,
        });
        setSubmissionsList(data);
      } catch (err) {
        console.error(err);
        toast.error("Failed to load submissions");
      } finally {
        setLoadingSubmissions(false);
      }
    },
    [assessmentId],
  );

  useEffect(() => {
    loadSubmissions(sectionFilter);
  }, [loadSubmissions, sectionFilter]);

  const filteredSubmissions = useMemo(() => {
    if (!subSearchQuery.trim()) return submissionsList;
    const q = subSearchQuery.toLowerCase().trim();
    return submissionsList.filter(
      (s) =>
        s.user?.name?.toLowerCase().includes(q) ||
        s.user?.username?.toLowerCase().includes(q) ||
        s.user?.email?.toLowerCase().includes(q) ||
        s.user?.section?.toLowerCase().includes(q),
    );
  }, [submissionsList, subSearchQuery]);

  const sortedSubmissions = useMemo(() => {
    if (!sortField) return filteredSubmissions;
    const multiplier = sortDirection === "asc" ? 1 : -1;

    return [...filteredSubmissions].sort((a, b) => {
      switch (sortField) {
        case "name":
          return (
            (a.user?.name || "").localeCompare(b.user?.name || "", undefined, {
              sensitivity: "base",
            }) * multiplier
          );
        case "username":
          return (
            (a.user?.username || "").localeCompare(
              b.user?.username || "",
              undefined,
              { numeric: true, sensitivity: "base" },
            ) * multiplier
          );
        case "status":
          return (
            (a.status || "").localeCompare(b.status || "", undefined, {
              sensitivity: "base",
            }) * multiplier
          );
        case "score":
          return ((a.score ?? 0) - (b.score ?? 0)) * multiplier;
        case "malpractice":
          return (
            ((a.malpracticeCount ?? 0) - (b.malpracticeCount ?? 0)) * multiplier
          );
        case "attempted": {
          const aTime = a.completedAt || a.createdAt
            ? new Date(a.completedAt || a.createdAt).getTime()
            : 0;
          const bTime = b.completedAt || b.createdAt
            ? new Date(b.completedAt || b.createdAt).getTime()
            : 0;
          return (aTime - bTime) * multiplier;
        }
      }
    });
  }, [filteredSubmissions, sortField, sortDirection]);

  const handleSort = useCallback(
    (field: SortField | null, direction: SortDirection) => {
      setSortField(field);
      setSortDirection(direction);
      setSubPage(1);
    },
    [],
  );

  const totalSubmissions = sortedSubmissions.length;
  const totalPages = Math.max(1, Math.ceil(totalSubmissions / subPageSize));
  const paginatedSubmissions = useMemo(() => {
    const start = (subPage - 1) * subPageSize;
    return sortedSubmissions.slice(start, start + subPageSize);
  }, [sortedSubmissions, subPage, subPageSize]);

  async function handleDeleteSubmission() {
    if (!deleteSubTargetId) return;
    try {
      setDeletingSub(true);
      const res = await deleteAssessmentSubmission(deleteSubTargetId);
      if (res.success) {
        toast.success("Student submission deleted (attempt reset)");
        setSubmissionsList((prev) =>
          prev.filter((s) => s.id !== deleteSubTargetId),
        );
      } else {
        toast.error(res.error || "Failed to delete submission");
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to delete submission",
      );
    } finally {
      setDeletingSub(false);
      setDeleteSubTargetId(null);
    }
  }

  function handleResetSession(sub: SubmissionRow) {
    const label =
      sub.user?.username?.toUpperCase() || sub.user?.name || "Student";
    setResetTarget({
      userId: sub.userId,
      label,
    });
  }

  const partColumns = useMemo(() => {
    const map = new Map<
      string,
      { partId: string; title: string; totalMarks: number }
    >();
    for (const sub of submissionsList) {
      for (const p of sub.partScores ?? []) {
        if (!map.has(p.partId)) {
          map.set(p.partId, {
            partId: p.partId,
            title: p.title,
            totalMarks: p.totalMarks,
          });
        }
      }
    }
    return Array.from(map.values());
  }, [submissionsList]);

  function handleExportCSV() {
    if (filteredSubmissions.length === 0) {
      toast.error("No submissions available to export");
      return;
    }

    const headers = [
      "#",
      "Student Name",
      "Username / Roll No",
      "Email",
      "Section",
      "Status",
      ...partColumns.map((p) => `${p.title} (${p.totalMarks})`),
      partColumns.length > 0 ? "Total Score" : "Score",
      "Total Marks",
      "Malpractice Alerts",
      "Attempted At",
    ];

    const escapeCsv = (val: unknown) => {
      const str = String(val ?? "");
      if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
      return str;
    };

    const rows = sortedSubmissions.map((s, i) => [
      i + 1,
      s.user?.name ?? "Unknown",
      s.user?.username ?? "-",
      s.user?.email ?? "-",
      s.user?.section ?? "-",
      s.status ?? "-",
      ...partColumns.map((col) => {
        const match = s.partScores?.find((p) => p.partId === col.partId);
        return match ? match.score : "-";
      }),
      s.score ?? 0,
      totalMarks,
      s.malpracticeCount ?? 0,
      s.completedAt || s.createdAt
        ? new Date(s.completedAt || s.createdAt).toLocaleString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "numeric",
          })
        : "-",
    ]);

    const csvContent = [headers, ...rows]
      .map((row) => row.map(escapeCsv).join(","))
      .join("\n");

    const selectedGroup =
      sectionFilter === "all"
        ? null
        : assignedGroups.find((g) => g.groupId === sectionFilter);
    const sectionSuffix = selectedGroup
      ? `_${selectedGroup.groupName.replace(/[^a-zA-Z0-9_-]/g, "_")}`
      : "";

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${assessmentTitle.replace(/[^a-zA-Z0-9_-]/g, "_")}${sectionSuffix}_Submissions.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success("Submissions exported successfully");
  }

  return (
    <div className="flex flex-1 flex-col gap-4 min-h-0 h-full w-full">
      {/* Breadcrumb Navigation Header */}
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Link
          href={backHref}
          className="hover:text-foreground hover:underline transition-colors flex items-center gap-1"
        >
          <ArrowLeft className="h-3.5 w-3.5 mr-0.5" />
          {backLabel}
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="text-foreground font-medium truncate">
          Submissions
        </span>
      </div>

      {/* Page Title & Subtitle */}
      <div className="flex flex-col gap-0.5">
        <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
          {assessmentTitle} - Submissions
        </h2>
        <p className="text-xs sm:text-sm text-muted-foreground">
          View and manage student attempts
        </p>
      </div>

      {/* Action Controls: Search, Section Filter & Export */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search students..."
            value={subSearchQuery}
            onChange={(e) => {
              setSubSearchQuery(e.target.value);
              setSubPage(1);
            }}
            className="pl-9 h-9 text-xs sm:text-sm bg-muted/20"
          />
        </div>

        <div className="flex items-center gap-2">
          {assignedGroups.length > 0 && (
            <Select
              value={sectionFilter}
              onValueChange={(value) => {
                setSectionFilter(value);
                setSubPage(1);
              }}
            >
              <SelectTrigger className="h-9 w-44 text-xs sm:text-sm">
                <SelectValue placeholder="All Sections" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Assigned Sections</SelectItem>
                {assignedGroups.map((g) => (
                  <SelectItem key={g.groupId} value={g.groupId}>
                    {g.groupName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportCSV}
            disabled={filteredSubmissions.length === 0}
            className="gap-1.5 h-9 text-xs sm:text-sm"
          >
            <Download className="h-3.5 w-3.5" />
            Export Results
          </Button>
        </div>
      </div>

      {/* Full Expanded Data Table Container */}
      <div className="overflow-auto rounded-lg border flex-1 min-h-0 relative bg-card">
        <Table>
          <TableHeader className="sticky top-0 z-10 bg-muted/80 backdrop-blur-xs">
            <TableRow>
              <TableHead className="w-12 text-center text-xs">#</TableHead>
              <TableHead className="text-xs">
                <SortableColumnHeader
                  title="Student"
                  field="name"
                  activeField={sortField}
                  direction={sortDirection}
                  onSort={handleSort}
                />
              </TableHead>
              <TableHead className="text-xs">
                <SortableColumnHeader
                  title="Username"
                  field="username"
                  activeField={sortField}
                  direction={sortDirection}
                  onSort={handleSort}
                />
              </TableHead>
              <TableHead className="text-xs">
                <SortableColumnHeader
                  title="Status"
                  field="status"
                  activeField={sortField}
                  direction={sortDirection}
                  onSort={handleSort}
                />
              </TableHead>
              <TableHead className="text-xs">
                <SortableColumnHeader
                  title="Score"
                  field="score"
                  activeField={sortField}
                  direction={sortDirection}
                  onSort={handleSort}
                />
              </TableHead>
              <TableHead className="text-xs">
                <SortableColumnHeader
                  title="Malpractice"
                  field="malpractice"
                  activeField={sortField}
                  direction={sortDirection}
                  onSort={handleSort}
                />
              </TableHead>
              <TableHead className="text-xs">
                <SortableColumnHeader
                  title="Attempted"
                  field="attempted"
                  activeField={sortField}
                  direction={sortDirection}
                  onSort={handleSort}
                />
              </TableHead>
              <TableHead className="text-right text-xs pr-4">
                Actions
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loadingSubmissions ? (
              <TableRow>
                <TableCell
                  colSpan={8}
                  className="h-48 text-center text-xs text-muted-foreground"
                >
                  <div className="flex items-center justify-center gap-2">
                    <Loader2 className="h-5 w-5 animate-spin text-primary" />
                    <span>Loading submissions...</span>
                  </div>
                </TableCell>
              </TableRow>
            ) : paginatedSubmissions.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={8}
                  className="h-48 text-center text-xs text-muted-foreground"
                >
                  <div className="flex flex-col items-center justify-center gap-2">
                    <GraduationCap className="h-8 w-8 text-muted-foreground/60" />
                    <p className="font-medium text-foreground">
                      {subSearchQuery
                        ? "No matching student submissions found."
                        : "No submissions recorded for this assessment yet."}
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              paginatedSubmissions.map((sub, idx) => {
                const serialNo = (subPage - 1) * subPageSize + idx + 1;
                const isCompleted = sub.status === "completed";
                const isInProgress = sub.status === "in_progress";

                return (
                  <TableRow key={sub.id} className="hover:bg-muted/40">
                    <TableCell className="text-center text-xs font-mono text-muted-foreground">
                      {serialNo}
                    </TableCell>

                    <TableCell className="py-2.5">
                      <div className="flex flex-col">
                        <span className="font-medium text-xs sm:text-sm text-foreground">
                          {sub.user?.name || "Student"}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {sub.user?.email || "-"}
                        </span>
                      </div>
                    </TableCell>

                    <TableCell className="text-xs font-mono text-foreground">
                      {sub.user?.username || "-"}
                      {sub.user?.section && (
                        <Badge
                          variant="outline"
                          className="ml-1.5 text-[10px] py-0 font-normal"
                        >
                          Sec {sub.user.section}
                        </Badge>
                      )}
                    </TableCell>

                    <TableCell>
                      <Badge
                        variant="secondary"
                        className={`capitalize text-[11px] font-normal ${
                          isCompleted
                            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                            : isInProgress
                              ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20"
                              : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {sub.status?.replace("_", " ") || "In Progress"}
                      </Badge>
                    </TableCell>

                    <TableCell className="text-xs font-bold text-foreground">
                      <div className="flex flex-col gap-0.5">
                        <span>{sub.score ?? 0}</span>
                        {sub.partScores && sub.partScores.length > 0 && (
                          <span className="text-[10px] font-normal text-muted-foreground whitespace-nowrap">
                            {sub.partScores
                              .map((p) => `${p.title}: ${p.score}/${p.totalMarks}`)
                              .join(" · ")}
                          </span>
                        )}
                      </div>
                    </TableCell>

                    <TableCell className="text-xs">
                      {sub.malpracticeCount > 0 ? (
                        <span className="text-destructive font-medium">
                          {sub.malpracticeCount}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">0</span>
                      )}
                    </TableCell>

                    <TableCell className="text-xs text-muted-foreground">
                      {sub.completedAt || sub.createdAt
                        ? new Date(
                            sub.completedAt || sub.createdAt,
                          ).toLocaleString("en-US", {
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "numeric",
                          })
                        : "-"}
                    </TableCell>

                    <TableCell className="text-right pr-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleResetSession(sub)}
                          title={
                            sub.hasActiveSession
                              ? "Student is currently logged in — click to reset session"
                              : "Clear any active login session for this student"
                          }
                          className="h-8 px-2 text-xs gap-1"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          Reset Login
                        </Button>
                        <Button
                          size="icon"
                          onClick={() => setDeleteSubTargetId(sub.id)}
                          title="Delete submission and reset attempt"
                          className="h-8 w-8 bg-destructive/80 hover:bg-destructive text-destructive-foreground"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* Pagination Footer */}
      <div className="flex items-center justify-between px-2 pt-1 pb-1">
        <div className="text-muted-foreground flex-1 text-sm">
          {totalSubmissions} row(s) total.
        </div>
        <div className="flex items-center space-x-6 lg:space-x-8">
          <div className="flex items-center space-x-2">
            <p className="text-sm font-medium">Rows per page</p>
            <Select
              value={`${subPageSize}`}
              onValueChange={(value) => {
                setSubPageSize(Number(value));
                setSubPage(1);
              }}
            >
              <SelectTrigger className="h-8 w-[70px]">
                <SelectValue placeholder={subPageSize} />
              </SelectTrigger>
              <SelectContent side="top">
                {[10, 20, 30, 50].map((size) => (
                  <SelectItem key={size} value={`${size}`}>
                    {size}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex w-[100px] items-center justify-center text-sm font-medium">
            Page {subPage} of {totalPages}
          </div>
          <div className="flex items-center space-x-2">
            <Button
              variant="outline"
              size="icon"
              className="hidden size-8 lg:flex"
              onClick={() => setSubPage(1)}
              disabled={subPage <= 1}
            >
              <span className="sr-only">Go to first page</span>
              <ChevronsLeft className="size-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              className="size-8"
              onClick={() => setSubPage((p) => Math.max(1, p - 1))}
              disabled={subPage <= 1}
            >
              <span className="sr-only">Go to previous page</span>
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              className="size-8"
              onClick={() => setSubPage((p) => Math.min(totalPages, p + 1))}
              disabled={subPage >= totalPages}
            >
              <span className="sr-only">Go to next page</span>
              <ChevronRight className="size-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              className="hidden size-8 lg:flex"
              onClick={() => setSubPage(totalPages)}
              disabled={subPage >= totalPages}
            >
              <span className="sr-only">Go to last page</span>
              <ChevronsRight className="size-4" />
            </Button>
          </div>
        </div>
      </div>

      {/* Confirm Delete Submission Alert Dialog */}
      <AlertDialog
        open={Boolean(deleteSubTargetId)}
        onOpenChange={(open) => !open && setDeleteSubTargetId(null)}
      >
        <AlertDialogContent className="w-[95vw] sm:max-w-md p-4 sm:p-6">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-base sm:text-lg">
              Delete Submission?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs sm:text-sm text-muted-foreground">
              Are you sure you want to delete this submission? This action
              cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col-reverse sm:flex-row gap-2 sm:gap-0">
            <AlertDialogCancel
              disabled={deletingSub}
              className="text-xs sm:text-sm"
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteSubmission}
              disabled={deletingSub}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90 text-xs sm:text-sm gap-1.5"
            >
              {deletingSub && (
                <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
              )}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* Confirmation Dialog for Resetting Student Login Session */}
      <ConfirmResetSessionDialog
        target={resetTarget}
        onOpenChange={(open) => {
          if (!open) setResetTarget(null);
        }}
        onSuccess={(userId) => {
          setSubmissionsList((prev) =>
            prev.map((item) =>
              item.userId === userId
                ? { ...item, hasActiveSession: false }
                : item,
            ),
          );
        }}
      />
    </div>
  );
}
