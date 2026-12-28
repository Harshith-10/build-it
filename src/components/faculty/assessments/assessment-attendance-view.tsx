"use client";

import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Circle,
  ClipboardList,
  Download,
  Loader2,
  LogOut,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  getAssessmentAttendance,
  getAvailableAssessmentSections,
  postAssessmentAttendance,
  saveAssessmentAttendance,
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
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { downloadExamAttendanceExcel } from "@/lib/download-submissions-excel";

interface AttendanceStudent {
  id: string;
  name: string;
  email: string;
  username: string | null;
  present: boolean;
  hasActiveSession?: boolean;
}

interface SectionOption {
  id: string;
  name: string;
}

interface AssessmentAttendanceViewProps {
  assessmentId: string;
  assessmentTitle: string;
  folderName: string;
  initialGroupId?: string;
  backHref?: string;
  onBack?: () => void;
}

export function AssessmentAttendanceView({
  assessmentId,
  assessmentTitle,
  folderName,
  initialGroupId,
  backHref,
  onBack,
}: AssessmentAttendanceViewProps) {
  const [sections, setSections] = useState<SectionOption[]>([]);
  const [sectionsLoaded, setSectionsLoaded] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState<string>("");
  const [students, setStudents] = useState<AttendanceStudent[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [posted, setPosted] = useState(false);
  const [hasSavedSectionAttendance, setHasSavedSectionAttendance] =
    useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [showPostDialog, setShowPostDialog] = useState(false);
  const [isSaving, startSaving] = useTransition();
  const [isPosting, startPosting] = useTransition();
  const [resetTarget, setResetTarget] = useState<ResetSessionTarget | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;

    async function loadSections() {
      setSectionsLoaded(false);
      setIsLoading(true);
      try {
        const available = await getAvailableAssessmentSections(assessmentId);
        if (cancelled) return;

        setSections(available);
        if (available.length === 0) {
          setSelectedGroupId("");
          setStudents([]);
          setIsLoading(false);
        } else if (
          initialGroupId &&
          available.some((s) => s.id === initialGroupId)
        ) {
          setSelectedGroupId(initialGroupId);
        } else {
          setSelectedGroupId(available[0].id);
        }
      } catch (err) {
        console.error("Failed to load assessment sections", err);
        if (!cancelled) {
          toast.error("Failed to load assigned sections");
          setIsLoading(false);
        }
      } finally {
        if (!cancelled) {
          setSectionsLoaded(true);
        }
      }
    }

    loadSections();
    return () => {
      cancelled = true;
    };
  }, [assessmentId, initialGroupId]);

  useEffect(() => {
    if (!sectionsLoaded || !selectedGroupId) return;
    let cancelled = false;

    async function loadAttendance() {
      setIsLoading(true);
      try {
        const filterGroup =
          selectedGroupId === "all" ? undefined : selectedGroupId;
        const res = await getAssessmentAttendance(assessmentId, filterGroup);
        if (cancelled) return;

        if (res.success && res.data) {
          setStudents(res.data.students);
          setPosted(res.data.attendancePosted);
          setHasSavedSectionAttendance(res.data.hasSavedSectionAttendance);
        } else {
          toast.error(res.error || "Failed to load attendance");
        }
      } catch (err) {
        console.error("Failed to fetch assessment attendance", err);
        if (!cancelled) {
          toast.error("Failed to load attendance");
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    loadAttendance();
    return () => {
      cancelled = true;
    };
  }, [assessmentId, selectedGroupId, sectionsLoaded]);

  const selectedSection = sections.find((s) => s.id === selectedGroupId);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        Boolean(s.username?.toLowerCase().includes(q)),
    );
  }, [students, searchQuery]);

  const presentIds = students.filter((s) => s.present).map((s) => s.id);
  const presentCount = presentIds.length;
  const totalCount = students.length;

  const toggleStudent = (id: string) => {
    setStudents((prev) =>
      prev.map((s) => (s.id === id ? { ...s, present: !s.present } : s)),
    );
  };

  const handleResetSession = (student: AttendanceStudent) => {
    setResetTarget({
      userId: student.id,
      label: student.username?.toUpperCase() || student.name,
    });
  };

  const selectAll = () => {
    const visibleIds = new Set(filteredStudents.map((s) => s.id));
    setStudents((prev) =>
      prev.map((s) => (visibleIds.has(s.id) ? { ...s, present: true } : s)),
    );
  };

  const deselectAll = () => {
    const visibleIds = new Set(filteredStudents.map((s) => s.id));
    setStudents((prev) =>
      prev.map((s) => (visibleIds.has(s.id) ? { ...s, present: false } : s)),
    );
  };

  const handleDownloadExcel = () => {
    downloadExamAttendanceExcel({
      examTitle: assessmentTitle,
      sectionName: selectedSection?.name,
      students,
    });
  };

  const handleSaveAttendance = () => {
    startSaving(async () => {
      const res = await saveAssessmentAttendance({
        assessmentId,
        presentStudentIds: presentIds,
        filterGroupId: selectedGroupId === "all" ? undefined : selectedGroupId,
        allStudentIds: students.map((s) => s.id),
      });
      if (res.success) {
        setHasSavedSectionAttendance(true);
        toast.success(
          posted
            ? "Live attendance updated successfully."
            : "Attendance saved successfully.",
        );
      } else {
        toast.error(res.error || "Failed to save attendance");
      }
    });
  };

  const handleConfirmPost = () => {
    startPosting(async () => {
      const saveRes = await saveAssessmentAttendance({
        assessmentId,
        presentStudentIds: presentIds,
        filterGroupId: selectedGroupId === "all" ? undefined : selectedGroupId,
        allStudentIds: students.map((s) => s.id),
      });
      if (!saveRes.success) {
        toast.error(
          saveRes.error || "Failed to save attendance before posting",
        );
        return;
      }

      const postRes = await postAssessmentAttendance(
        assessmentId,
        selectedGroupId === "all" ? undefined : selectedGroupId,
      );
      if (postRes.success) {
        setPosted(true);
        setHasSavedSectionAttendance(true);
        toast.success(
          "Attendance posted! Absent students are now locked out of this assessment.",
        );
      } else {
        toast.error(postRes.error || "Failed to post attendance");
      }
    });
  };

  return (
    <div className="flex flex-1 flex-col gap-4 min-h-0 h-full w-full">
      {/* Breadcrumb Navigation Header */}
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {backHref ? (
          <Link
            href={backHref}
            className="hover:text-foreground hover:underline transition-colors flex items-center gap-1"
          >
            <ArrowLeft className="h-3.5 w-3.5 mr-0.5" />
            {folderName}
          </Link>
        ) : (
          <button
            type="button"
            onClick={onBack}
            className="hover:text-foreground hover:underline transition-colors flex items-center gap-1"
          >
            <ArrowLeft className="h-3.5 w-3.5 mr-0.5" />
            {folderName}
          </button>
        )}
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="text-foreground font-medium truncate">Attendance</span>
      </div>

      {/* Page Title & Subtitle */}
      <div className="flex flex-col gap-0.5">
        <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
          {assessmentTitle} - Attendance
        </h2>
        <p className="text-xs sm:text-sm text-muted-foreground">
          Mark and post student attendance for your assigned section. Absent
          students will be locked out.
        </p>
      </div>

      {/* Controls & Filter Bar */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 bg-muted/40 p-3.5 rounded-xl border">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search by name or roll no..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 h-8 text-xs sm:text-sm bg-background"
              disabled={isLoading || students.length === 0}
            />
          </div>

          {sections.length > 1 && (
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                Section:
              </span>
              <Select
                value={selectedGroupId}
                onValueChange={setSelectedGroupId}
              >
                <SelectTrigger className="w-44 h-8 bg-background text-xs sm:text-sm">
                  <SelectValue placeholder="Select section..." />
                </SelectTrigger>
                <SelectContent>
                  {sections.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                  <SelectItem value="all">All Assigned Sections</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}

          {sections.length === 1 && (
            <Badge
              variant="outline"
              className="font-mono text-xs px-2.5 py-1 bg-background"
            >
              {sections[0].name}
            </Badge>
          )}

          <div className="flex items-center gap-2 text-xs sm:text-sm text-muted-foreground bg-background px-3 py-1 rounded-lg border">
            <ClipboardList className="h-3.5 w-3.5" />
            <span>
              <span className="font-semibold text-foreground">
                {presentCount}
              </span>{" "}
              / {totalCount} present
            </span>
          </div>

          {posted ? (
            <Badge className="bg-green-500/15 text-green-700 dark:text-green-400 border-green-300 dark:border-green-800 gap-1.5 py-1 px-2.5">
              <ShieldCheck className="h-3.5 w-3.5" />
              Attendance Posted (Lockout Active)
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className="text-muted-foreground gap-1.5 py-1 px-2.5 bg-background"
            >
              <Circle className="h-3 w-3" />
              Not Posted (No Lockout)
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap justify-end">
          <Button
            variant="ghost"
            size="sm"
            onClick={selectAll}
            className="text-xs h-8"
            disabled={isLoading || filteredStudents.length === 0}
          >
            Select All
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={deselectAll}
            className="text-xs h-8"
            disabled={isLoading || filteredStudents.length === 0}
          >
            Deselect All
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleDownloadExcel}
            className="gap-1.5 text-xs h-8"
            disabled={isLoading || students.length === 0}
          >
            <Download className="h-3.5 w-3.5" />
            Download Excel
          </Button>
          {!posted && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleSaveAttendance}
              disabled={
                isLoading || isSaving || isPosting || students.length === 0
              }
              className="text-xs h-8"
            >
              {isSaving && (
                <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
              )}
              Save Attendance
            </Button>
          )}
          {!posted ? (
            <Button
              size="sm"
              onClick={() => setShowPostDialog(true)}
              disabled={
                isLoading || isSaving || isPosting || students.length === 0
              }
              className="bg-green-600 hover:bg-green-700 text-white text-xs h-8 gap-1.5"
            >
              {isPosting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <ShieldAlert className="h-3.5 w-3.5" />
              Post Attendance
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={handleSaveAttendance}
              disabled={
                isLoading || isSaving || isPosting || students.length === 0
              }
              className="bg-green-600 hover:bg-green-700 text-white text-xs h-8"
            >
              {isSaving && (
                <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
              )}
              Update Live Attendance
            </Button>
          )}
        </div>
      </div>

      {posted && !isLoading && !hasSavedSectionAttendance && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/70 dark:bg-amber-950/20 dark:border-amber-900 p-3.5 text-sm text-amber-800 dark:text-amber-300">
          <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">
              Lockout is already active on this assessment, and this section has
              not been saved yet.
            </p>
            <p className="text-xs opacity-90 mt-0.5">
              Students in this section are not locked out until you save. Mark
              present students (or click Select All) before clicking
              &quot;Update Live Attendance&quot;.
            </p>
          </div>
        </div>
      )}

      {posted && !isLoading && hasSavedSectionAttendance && (
        <div className="flex items-start gap-3 rounded-xl border border-green-200 bg-green-50/60 dark:bg-green-950/20 dark:border-green-900 p-3.5 text-sm text-green-800 dark:text-green-300">
          <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-green-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Attendance is posted and live.</p>
            <p className="text-xs opacity-90 mt-0.5">
              Students marked absent are immediately locked out from starting or
              continuing this assessment. You can toggle status and click
              &quot;Update Live Attendance&quot; to restore access or mark
              someone absent at any time.
            </p>
          </div>
        </div>
      )}

      {/* Full Expanded Student List */}
      <div className="overflow-auto rounded-xl border flex-1 min-h-0 bg-card shadow-sm">
        {isLoading ? (
          <div className="flex h-full min-h-[12rem] items-center justify-center p-12 text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin mr-2" />
            <span>Loading student list...</span>
          </div>
        ) : sections.length === 0 || students.length === 0 ? (
          <div className="flex h-full min-h-[14rem] flex-col items-center justify-center p-10 text-center">
            <div className="bg-muted mb-4 rounded-full p-4">
              <Users className="h-8 w-8 text-muted-foreground" />
            </div>
            <h3 className="text-lg font-medium">No Students Found</h3>
            <p className="text-muted-foreground mt-1 max-w-sm text-sm">
              {sections.length === 0
                ? "You are not assigned to any section for this assessment."
                : "There are no students enrolled in your assigned section(s) for this assessment."}
            </p>
          </div>
        ) : filteredStudents.length === 0 ? (
          <div className="flex h-full min-h-[12rem] flex-col items-center justify-center p-10 text-center text-sm text-muted-foreground">
            No students match &quot;{searchQuery}&quot;.
          </div>
        ) : (
          <div className="divide-y">
            {filteredStudents.map((student) => (
              <div
                key={student.id}
                className={`w-full flex items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-muted/40 ${
                  student.present
                    ? "bg-green-50/40 dark:bg-green-950/15"
                    : "bg-background"
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleStudent(student.id)}
                  className="flex flex-1 items-center gap-3.5 min-w-0 text-left cursor-pointer"
                >
                  {student.present ? (
                    <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-green-400 shrink-0" />
                  ) : (
                    <Circle className="h-5 w-5 text-muted-foreground/50 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold tracking-wide text-foreground">
                        {student.username
                          ? student.username.toUpperCase()
                          : student.name}
                      </span>
                      {student.username && (
                        <span className="text-xs text-muted-foreground truncate">
                          {student.name}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground truncate">
                      {student.email}
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  {student.hasActiveSession && (
                    <Badge
                      variant="outline"
                      className="bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-300 dark:border-blue-800 text-xs px-2 py-0.5"
                    >
                      Logged In
                    </Badge>
                  )}

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2.5 text-xs gap-1"
                    onClick={() => handleResetSession(student)}
                    title="Clear student's active login session so they can log in on another PC"
                  >
                    <LogOut className="h-3 w-3" />
                    Reset Login
                  </Button>

                  <Badge
                    variant="outline"
                    className={
                      student.present
                        ? "bg-green-100/70 text-green-800 dark:bg-green-900/40 dark:text-green-300 border-green-300 dark:border-green-800 text-xs px-2.5 py-0.5"
                        : "text-muted-foreground text-xs px-2.5 py-0.5 border-dashed"
                    }
                  >
                    {student.present ? "Present" : "Absent"}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Confirmation Dialog for Posting Attendance */}
      <AlertDialog open={showPostDialog} onOpenChange={setShowPostDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              Post Attendance &amp; Lock Out Absent Students?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 pt-2 text-sm text-muted-foreground">
                <p>
                  Posting attendance activates assessment lockout. Currently,{" "}
                  <span className="font-semibold text-foreground">
                    {presentCount} of {totalCount}
                  </span>{" "}
                  students are marked present.
                </p>
                <p className="font-medium text-destructive">
                  {totalCount - presentCount} absent student
                  {totalCount - presentCount !== 1 ? "s" : ""} will receive an
                  &quot;Attendance Lockout&quot; screen and will not be able to
                  start or continue this assessment.
                </p>
                <p className="text-xs text-muted-foreground">
                  You can still modify and update attendance at any time after
                  posting.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-green-600 hover:bg-green-700 text-white"
              onClick={() => {
                setShowPostDialog(false);
                handleConfirmPost();
              }}
            >
              Confirm &amp; Post Attendance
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
          setStudents((prev) =>
            prev.map((s) =>
              s.id === userId ? { ...s, hasActiveSession: false } : s,
            ),
          );
        }}
      />
    </div>
  );
}
