"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  deleteMcqAttempt,
  getAvailableMcqSections,
  getMcqAttemptMalpracticeEvents,
  getMcqSubmissions,
} from "@/actions/admin/mcq";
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { formatLocalDateTime } from "@/lib/date-time";
import { downloadMcqResultsExcel } from "@/lib/mcq";

type SubmissionRow = {
  attemptId: string | null;
  userId: string;
  name: string;
  email: string;
  username: string | null;
  groupName: string;
  status: string;
  score: number;
  correctCount: number;
  totalQuestions: number;
  totalMarks: number;
  malpracticeCount: number;
  isTerminated: boolean;
  startedAt: Date | string | null;
  completedAt: Date | string | null;
};

export function McqSubmissionsView({ examId }: { examId: string }) {
  const [sections, setSections] = useState<{ id: string; name: string }[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [examTitle, setExamTitle] = useState("MCQ Exam");
  const [totalMarks, setTotalMarks] = useState(0);
  const [stats, setStats] = useState({
    totalStudents: 0,
    completed: 0,
    inProgress: 0,
    notStarted: 0,
    terminated: 0,
    avgScore: 0,
  });
  const [rows, setRows] = useState<SubmissionRow[]>([]);

  const [resetAttemptId, setResetAttemptId] = useState<string | null>(null);
  const [malpracticeModal, setMalpracticeModal] = useState<{
    open: boolean;
    studentName: string;
    events: Array<{
      id: string;
      type: string;
      details: string | null;
      createdAt: Date | string;
    }>;
  }>({ open: false, studentName: "", events: [] });

  useEffect(() => {
    getAvailableMcqSections(examId)
      .then((secs) => {
        setSections(secs);
      })
      .catch(console.error);
  }, [examId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getMcqSubmissions({
        examId,
        groupId: selectedGroupId === "all" ? undefined : selectedGroupId,
        search,
      });
      if (res.success) {
        setExamTitle(res.examTitle);
        setTotalMarks(res.totalMarks);
        setStats(res.stats);
        setRows(res.rows);
      } else {
        toast.error(res.error || "Failed to load submissions");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to load submissions");
    } finally {
      setLoading(false);
    }
  }, [examId, selectedGroupId, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleOpenMalpractice = async (row: SubmissionRow) => {
    if (!row.attemptId) return;
    const events = await getMcqAttemptMalpracticeEvents(row.attemptId);
    setMalpracticeModal({
      open: true,
      studentName: row.name,
      events,
    });
  };

  const handleConfirmReset = async () => {
    if (!resetAttemptId) return;
    const res = await deleteMcqAttempt(resetAttemptId);
    setResetAttemptId(null);
    if (res.success) {
      toast.success("Student attempt reset successfully.");
      loadData();
    } else {
      toast.error(res.error || "Failed to reset attempt");
    }
  };

  const handleExport = () => {
    downloadMcqResultsExcel({
      examTitle,
      rows: rows.map((r) => ({
        rollNo: r.username,
        name: r.name,
        email: r.email,
        groupName: r.groupName,
        status: r.isTerminated ? "terminated" : r.status,
        correctCount: r.correctCount,
        totalQuestions: r.totalQuestions,
        score: r.score,
        totalMarks: r.totalMarks,
        malpracticeCount: r.malpracticeCount,
        isTerminated: r.isTerminated,
        completedAt: r.completedAt,
      })),
    });
  };

  return (
    <div className="flex flex-1 flex-col gap-4 min-h-0 overflow-hidden">
      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 shrink-0">
        <Card>
          <CardHeader className="pb-1 pt-3 px-4">
            <CardTitle className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5" /> Assigned Students
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3 px-4 text-xl font-bold">
            {stats.totalStudents}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1 pt-3 px-4">
            <CardTitle className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />{" "}
              Completed
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3 px-4 text-xl font-bold">
            {stats.completed}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1 pt-3 px-4">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              In Progress / Pending
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3 px-4 text-xl font-bold">
            {stats.inProgress}{" "}
            <span className="text-xs font-normal text-muted-foreground">
              / {stats.notStarted} not started
            </span>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1 pt-3 px-4">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              Average Score
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3 px-4 text-xl font-bold">
            {stats.avgScore}{" "}
            <span className="text-xs font-normal text-muted-foreground">
              / {totalMarks}
            </span>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1 pt-3 px-4">
            <CardTitle className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
              <ShieldAlert className="h-3.5 w-3.5 text-destructive" />{" "}
              Terminated
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3 px-4 text-xl font-bold text-destructive">
            {stats.terminated}
          </CardContent>
        </Card>
      </div>

      {/* Filters & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-64">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search name, roll no, email..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 h-9 text-xs"
            />
          </div>
          {sections.length > 1 && (
            <Select value={selectedGroupId} onValueChange={setSelectedGroupId}>
              <SelectTrigger className="w-[180px] h-9 text-xs">
                <SelectValue placeholder="Filter section" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Assigned Sections</SelectItem>
                {sections.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={loadData}
            disabled={loading}
            className="gap-1.5"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          <Button
            size="sm"
            onClick={handleExport}
            disabled={loading || rows.length === 0}
            className="gap-1.5"
          >
            <Download className="h-3.5 w-3.5" />
            Export Excel
          </Button>
        </div>
      </div>

      {/* Table */}
      <div className="flex-1 min-h-0 overflow-auto border rounded-lg bg-card">
        {loading ? (
          <div className="flex items-center justify-center p-16">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-12 text-center text-sm text-muted-foreground">
            No matching students found.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">#</TableHead>
                <TableHead>Student</TableHead>
                <TableHead>Section</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Correct</TableHead>
                <TableHead>Score</TableHead>
                <TableHead>Malpractice</TableHead>
                <TableHead>Completed At</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={r.userId}>
                  <TableCell className="text-xs text-muted-foreground">
                    {i + 1}
                  </TableCell>
                  <TableCell>
                    <div className="text-sm font-medium">{r.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.username ? `${r.username} · ` : ""}
                      {r.email}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{r.groupName}</Badge>
                  </TableCell>
                  <TableCell>
                    {r.isTerminated ? (
                      <Badge variant="destructive">Terminated</Badge>
                    ) : r.status === "completed" ? (
                      <Badge>Completed</Badge>
                    ) : r.status === "in_progress" ? (
                      <Badge variant="secondary">In Progress</Badge>
                    ) : (
                      <Badge
                        variant="outline"
                        className="text-muted-foreground"
                      >
                        Not Started
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    {r.status === "not_started"
                      ? "-"
                      : `${r.correctCount} / ${r.totalQuestions}`}
                  </TableCell>
                  <TableCell className="font-semibold text-sm">
                    {r.status === "not_started"
                      ? "-"
                      : `${r.score} / ${r.totalMarks}`}
                  </TableCell>
                  <TableCell>
                    {r.malpracticeCount > 0 && r.attemptId ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs text-amber-600 dark:text-amber-400 gap-1"
                        onClick={() => handleOpenMalpractice(r)}
                      >
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {r.malpracticeCount}
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">0</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {r.completedAt
                      ? formatLocalDateTime(new Date(r.completedAt), {
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "numeric",
                        })
                      : "-"}
                  </TableCell>
                  <TableCell className="text-right">
                    {r.attemptId && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs text-destructive hover:text-destructive gap-1"
                        onClick={() => setResetAttemptId(r.attemptId)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Reset
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <AlertDialog
        open={Boolean(resetAttemptId)}
        onOpenChange={(o) => !o && setResetAttemptId(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset Student Attempt?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes the student&apos;s current MCQ attempt and score so
              they can start a fresh attempt during an active exam window.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmReset}>
              Reset Attempt
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog
        open={malpracticeModal.open}
        onOpenChange={(open) =>
          setMalpracticeModal((prev) => ({ ...prev, open }))
        }
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Malpractice Log — {malpracticeModal.studentName}
            </DialogTitle>
            <DialogDescription>
              Recorded proctoring violations during this MCQ attempt.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-72 overflow-y-auto divide-y border rounded-md">
            {malpracticeModal.events.length === 0 ? (
              <div className="p-4 text-xs text-muted-foreground">
                No violation events recorded.
              </div>
            ) : (
              malpracticeModal.events.map((ev) => (
                <div key={ev.id} className="p-3 text-xs space-y-0.5">
                  <div className="flex items-center justify-between font-medium">
                    <span className="capitalize">
                      {ev.type.replace(/_/g, " ")}
                    </span>
                    <span className="text-muted-foreground">
                      {formatLocalDateTime(new Date(ev.createdAt), {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "numeric",
                        second: "numeric",
                      })}
                    </span>
                  </div>
                  {ev.details && (
                    <div className="text-muted-foreground">{ev.details}</div>
                  )}
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
