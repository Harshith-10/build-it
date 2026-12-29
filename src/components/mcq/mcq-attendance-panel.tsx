"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  ClipboardList,
  Download,
  Loader2,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  getAvailableMcqSections,
  getMcqAttendance,
  postMcqAttendance,
  saveMcqAttendance,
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
}

interface SectionOption {
  id: string;
  name: string;
}

export function McqAttendancePanel({
  examId,
  examTitle,
}: {
  examId: string;
  examTitle: string;
}) {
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

  useEffect(() => {
    let cancelled = false;
    async function loadSections() {
      setSectionsLoaded(false);
      setIsLoading(true);
      try {
        const available = await getAvailableMcqSections(examId);
        if (cancelled) return;
        setSections(available);
        if (available.length === 0) {
          setSelectedGroupId("");
          setStudents([]);
          setIsLoading(false);
        } else {
          setSelectedGroupId(available[0].id);
        }
      } catch (err) {
        console.error(err);
        if (!cancelled) {
          toast.error("Failed to load assigned sections");
          setIsLoading(false);
        }
      } finally {
        if (!cancelled) setSectionsLoaded(true);
      }
    }
    loadSections();
    return () => {
      cancelled = true;
    };
  }, [examId]);

  useEffect(() => {
    if (!sectionsLoaded || !selectedGroupId) return;
    let cancelled = false;
    async function loadAttendance() {
      setIsLoading(true);
      try {
        const filterGroup =
          selectedGroupId === "all" ? undefined : selectedGroupId;
        const res = await getMcqAttendance(examId, filterGroup);
        if (cancelled) return;
        if (res.success && res.data) {
          setStudents(res.data.students);
          setPosted(res.data.attendancePosted);
          setHasSavedSectionAttendance(res.data.hasSavedSectionAttendance);
        } else {
          toast.error(res.error || "Failed to load attendance");
        }
      } catch (err) {
        console.error(err);
        if (!cancelled) toast.error("Failed to load attendance");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }
    loadAttendance();
    return () => {
      cancelled = true;
    };
  }, [examId, selectedGroupId, sectionsLoaded]);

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

  const handleSave = () => {
    startSaving(async () => {
      const res = await saveMcqAttendance({
        examId,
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
      const filterGroup =
        selectedGroupId === "all" ? undefined : selectedGroupId;
      const saveRes = await saveMcqAttendance({
        examId,
        presentStudentIds: presentIds,
        filterGroupId: filterGroup,
        allStudentIds: students.map((s) => s.id),
      });
      if (!saveRes.success) {
        toast.error(
          saveRes.error || "Failed to save attendance before posting",
        );
        return;
      }

      const postRes = await postMcqAttendance(examId, filterGroup);
      if (postRes.success) {
        setPosted(true);
        setHasSavedSectionAttendance(true);
        toast.success(
          selectedSection
            ? `Attendance posted for ${selectedSection.name}! Absent students in this section are now locked out.`
            : "Attendance posted for all assigned sections! Absent students are now locked out.",
        );
      } else {
        toast.error(postRes.error || "Failed to post attendance");
      }
    });
  };

  return (
    <div className="flex flex-1 flex-col gap-4 min-h-0 h-full">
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

          {sections.length > 0 && (
            <Select value={selectedGroupId} onValueChange={setSelectedGroupId}>
              <SelectTrigger className="w-full sm:w-[200px] h-8 text-xs sm:text-sm bg-background">
                <SelectValue placeholder="Select section" />
              </SelectTrigger>
              <SelectContent>
                {sections.length > 1 && (
                  <SelectItem value="all">All Assigned Sections</SelectItem>
                )}
                {sections.map((sec) => (
                  <SelectItem key={sec.id} value={sec.id}>
                    {sec.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {!isLoading && (
            <Badge variant="outline" className="gap-1.5 py-1 px-2.5 text-xs">
              <Users className="h-3.5 w-3.5 text-muted-foreground" />
              <span>
                Present: <strong>{presentCount}</strong> / {totalCount}
              </span>
            </Badge>
          )}

          {posted ? (
            <Badge className="bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 gap-1 py-1 px-2.5 text-xs">
              <ShieldCheck className="h-3.5 w-3.5" />
              Attendance Posted (Absent Locked Out)
            </Badge>
          ) : (
            <Badge
              variant="secondary"
              className="bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20 gap-1 py-1 px-2.5 text-xs"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Draft (Not Posted)
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={selectAll}
            disabled={isLoading || filteredStudents.length === 0}
            className="h-8 text-xs"
          >
            Mark All Present
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={deselectAll}
            disabled={isLoading || filteredStudents.length === 0}
            className="h-8 text-xs"
          >
            Mark All Absent
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              downloadExamAttendanceExcel({
                examTitle,
                sectionName: selectedSection?.name,
                students,
              })
            }
            disabled={isLoading || students.length === 0}
            className="h-8 text-xs gap-1.5"
          >
            <Download className="h-3.5 w-3.5" />
            Export Excel
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleSave}
            disabled={
              isLoading || isSaving || isPosting || students.length === 0
            }
            className="h-8 text-xs gap-1.5"
          >
            {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {posted ? "Update Attendance" : "Save Draft"}
          </Button>
          {!posted && (
            <Button
              type="button"
              size="sm"
              onClick={() => setShowPostDialog(true)}
              disabled={
                isLoading || isSaving || isPosting || students.length === 0
              }
              className="h-8 text-xs gap-1.5"
            >
              {isPosting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <ClipboardList className="h-3.5 w-3.5" />
              Post Attendance
            </Button>
          )}
        </div>
      </div>

      {hasSavedSectionAttendance && !posted && (
        <div className="text-xs text-muted-foreground flex items-center gap-1.5 px-1">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
          Draft saved for this section. Click &quot;Post Attendance&quot; to
          enforce lockout for absent students.
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto border rounded-xl bg-card">
        {isLoading ? (
          <div className="flex items-center justify-center p-16">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : filteredStudents.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-16 text-center text-muted-foreground text-sm">
            No students found in the selected section.
          </div>
        ) : (
          <div className="divide-y">
            {filteredStudents.map((student) => (
              <button
                key={student.id}
                type="button"
                onClick={() => toggleStudent(student.id)}
                className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-muted/40 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {student.present ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0" />
                  ) : (
                    <Circle className="h-5 w-5 text-muted-foreground/60 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">
                      {student.name}
                    </div>
                    <div className="text-xs text-muted-foreground truncate">
                      {student.username ? `${student.username} · ` : ""}
                      {student.email}
                    </div>
                  </div>
                </div>
                <Badge
                  variant={student.present ? "default" : "outline"}
                  className={
                    student.present
                      ? "bg-emerald-600 hover:bg-emerald-600 text-white"
                      : "text-destructive border-destructive/30"
                  }
                >
                  {student.present ? "Present" : "Absent"}
                </Badge>
              </button>
            ))}
          </div>
        )}
      </div>

      <AlertDialog open={showPostDialog} onOpenChange={setShowPostDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              {selectedSection
                ? `Post MCQ Attendance for ${selectedSection.name}?`
                : "Post MCQ Attendance for Assigned Sections?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Posting attendance will immediately lock out any student marked{" "}
              <strong>Absent</strong> ({totalCount - presentCount} student(s) in{" "}
              {selectedSection ? selectedSection.name : "the selected sections"}
              ) from starting or continuing this MCQ exam. Other sections will
              not be affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmPost}>
              Confirm &amp; Post
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
