"use client";

import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useState } from "react";
import { toast } from "sonner";
import { saveMcqSectionScheduleAndQb } from "@/actions/admin/mcq";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DateTimePicker } from "@/components/ui/date-time-picker";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import type { McqStrategyConfig, McqStrategyType } from "@/db/schema/mcq";
import {
  downloadMcqQuestionBankExcel,
  downloadMcqSampleTemplate,
  type McqParseError,
  type McqQuestionInput,
  parseMcqWorkbook,
  validateMcqPoolSplit,
} from "@/lib/mcq";

export type FacultyMcqSectionQuestion = {
  questionText: string;
  optionA: string;
  optionB: string;
  optionC: string;
  optionD: string;
  optionE?: string | null;
  optionF?: string | null;
  difficulty?: string;
  questionType?: string;
  correctOption: string;
  correctOptions?: string[];
};

export type FacultyMcqSectionOption = {
  groupId: string;
  groupName: string;
  startTime: Date | string;
  endTime: Date | string;
  hasAttempts: boolean;
  hasCustomQuestionBank: boolean;
  currentQuestions: FacultyMcqSectionQuestion[];
};

export function McqScheduleSectionDialog({
  examId,
  examTitle,
  questionCount,
  strategyType = "random_n",
  strategyConfig,
  sections,
}: {
  examId: string;
  examTitle: string;
  questionCount: number;
  strategyType?: McqStrategyType;
  strategyConfig?: McqStrategyConfig | null;
  sections: FacultyMcqSectionOption[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState(
    sections[0]?.groupId ?? "",
  );
  const [startTime, setStartTime] = useState(
    sections[0]?.startTime ? new Date(sections[0].startTime).toISOString() : "",
  );
  const [endTime, setEndTime] = useState(
    sections[0]?.endTime ? new Date(sections[0].endTime).toISOString() : "",
  );
  const [uploadedQuestions, setUploadedQuestions] = useState<
    McqQuestionInput[]
  >([]);
  const [uploadErrors, setUploadErrors] = useState<McqParseError[]>([]);
  const [uploadedFileName, setUploadedFileName] = useState("");
  const [saving, setSaving] = useState(false);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const selectedSection =
    sections.find((s) => s.groupId === selectedGroupId) ?? sections[0];

  const resetUploadState = () => {
    setUploadedQuestions([]);
    setUploadErrors([]);
    setUploadedFileName("");
  };

  const handleOpen = () => {
    const initial =
      sections.find((s) => s.groupId === selectedGroupId) ?? sections[0];
    if (initial) {
      setSelectedGroupId(initial.groupId);
      setStartTime(new Date(initial.startTime).toISOString());
      setEndTime(new Date(initial.endTime).toISOString());
    }
    resetUploadState();
    setOpen(true);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      resetUploadState();
    }
    setOpen(nextOpen);
  };

  const handleGroupChange = (groupId: string) => {
    setSelectedGroupId(groupId);
    const found = sections.find((s) => s.groupId === groupId);
    if (found) {
      setStartTime(new Date(found.startTime).toISOString());
      setEndTime(new Date(found.endTime).toISOString());
    }
    resetUploadState();
  };

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    if (selectedSection?.hasAttempts) {
      toast.error(
        "Cannot replace question bank because students in this section have already attempted this exam.",
      );
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const result = parseMcqWorkbook(buffer);
      setUploadedFileName(file.name);
      setUploadedQuestions(result.questions);
      setUploadErrors(result.errors);

      if (result.questions.length === 0) {
        toast.error("No valid MCQ rows found in the uploaded file.");
      } else {
        toast.success(
          `Loaded ${result.questions.length} valid question${result.questions.length === 1 ? "" : "s"} for ${selectedSection?.groupName ?? "section"}.`,
        );
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to parse file. Please upload a valid .csv or .xlsx.");
    }
  };

  const hasNewQuestions = uploadedQuestions.length > 0;
  const poolSplit = validateMcqPoolSplit(
    uploadedQuestions,
    questionCount,
    strategyType,
    strategyConfig,
  );
  const exceedsRequiredCount =
    hasNewQuestions && questionCount > uploadedQuestions.length;
  const hasInvalidUpload =
    hasNewQuestions &&
    (Boolean(selectedSection?.hasAttempts) ||
      exceedsRequiredCount ||
      !poolSplit.valid);

  const handleSave = async () => {
    if (!selectedGroupId || !startTime || !endTime) {
      toast.error("Please select section, start time, and end time.");
      return;
    }
    if (new Date(endTime) <= new Date(startTime)) {
      toast.error("End time must be after start time.");
      return;
    }
    if (hasNewQuestions) {
      if (selectedSection?.hasAttempts) {
        toast.error(
          "Cannot replace question bank because students in this section have already started attempts.",
        );
        return;
      }
      if (exceedsRequiredCount) {
        toast.error(
          `No. of Questions (${questionCount}) cannot exceed uploaded pool (${uploadedQuestions.length}).`,
        );
        return;
      }
      if (!poolSplit.valid) {
        toast.error(
          poolSplit.error ||
            "Question bank does not match required strategy counts.",
        );
        return;
      }
    }

    setSaving(true);
    try {
      const res = await saveMcqSectionScheduleAndQb({
        examId,
        groupId: selectedGroupId,
        startTime,
        endTime,
        questions: hasNewQuestions ? uploadedQuestions : undefined,
      });
      if (res.success) {
        toast.success(
          hasNewQuestions
            ? `Schedule and question bank updated for ${selectedSection?.groupName ?? "section"}.`
            : `Schedule updated for ${selectedSection?.groupName ?? "section"}.`,
        );
        handleOpenChange(false);
        router.refresh();
      } else {
        toast.error(res.error || "Failed to update section.");
      }
    } finally {
      setSaving(false);
    }
  };

  if (sections.length === 0) return null;

  return (
    <>
      <Button
        variant="default"
        size="sm"
        className="gap-1.5"
        onClick={handleOpen}
      >
        <CalendarClock className="h-4 w-4" />
        Schedule &amp; Edit
      </Button>

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>Schedule &amp; Edit Section</DialogTitle>
            <DialogDescription>
              Select your assigned section in <strong>{examTitle}</strong> to
              update its login window or upload a section-specific question
              bank without affecting other sections.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 overflow-y-auto pr-1 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Assigned Section</Label>
              <Select value={selectedGroupId} onValueChange={handleGroupChange}>
                <SelectTrigger>
                  <SelectValue placeholder="Select section" />
                </SelectTrigger>
                <SelectContent>
                  {sections.map((s) => (
                    <SelectItem key={s.groupId} value={s.groupId}>
                      {s.groupName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">
                  Start Date &amp; Time (Login Start Time)
                </Label>
                <DateTimePicker
                  value={startTime}
                  onChange={setStartTime}
                  placeholder="Select start time"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">
                  End Date &amp; Time (Login End Time)
                </Label>
                <DateTimePicker
                  value={endTime}
                  onChange={setEndTime}
                  placeholder="Select end time"
                />
              </div>
            </div>

            <div className="border-t pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Label className="text-xs font-semibold">
                      Question Bank for {selectedSection?.groupName} (Optional)
                    </Label>
                    <Badge
                      variant={
                        selectedSection?.hasCustomQuestionBank
                          ? "default"
                          : "secondary"
                      }
                      className="text-[10px]"
                    >
                      {selectedSection?.hasCustomQuestionBank
                        ? `Custom Section QB (${selectedSection.currentQuestions.length})`
                        : `Exam Default QB (${selectedSection?.currentQuestions.length ?? 0})`}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Leave empty to keep the current question bank, or upload a
                    file to override only {selectedSection?.groupName}.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedSection &&
                    selectedSection.currentQuestions.length > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs gap-1"
                        onClick={() =>
                          downloadMcqQuestionBankExcel({
                            examTitle: `${examTitle}_${selectedSection.groupName}`,
                            questions: selectedSection.currentQuestions,
                          })
                        }
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download Current
                      </Button>
                    )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs gap-1"
                    onClick={downloadMcqSampleTemplate}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Sample .xlsx
                  </Button>
                </div>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  handleFileChange(file);
                  e.target.value = "";
                }}
              />

              <button
                type="button"
                disabled={Boolean(selectedSection?.hasAttempts)}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0] ?? null;
                  handleFileChange(file);
                }}
                className="w-full border-2 border-dashed rounded-lg p-5 text-center hover:border-primary/60 hover:bg-muted/30 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                <div className="flex flex-col items-center gap-1.5">
                  <Upload className="h-6 w-6 text-muted-foreground" />
                  <div className="text-xs sm:text-sm font-medium">
                    {selectedSection?.hasAttempts
                      ? `Question bank locked (students in ${selectedSection.groupName} have already attempted)`
                      : `Click or drag & drop .xlsx or .csv for ${selectedSection?.groupName}`}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {strategyType === "difficulty_mix" && strategyConfig
                      ? `Required difficulty_level (easy: ${strategyConfig.easy ?? 0}, medium: ${strategyConfig.medium ?? 0}, hard: ${strategyConfig.hard ?? 0}); options A–D required, E & F optional`
                      : `Required: difficulty_level (easy/medium/hard), options A–D (E & F optional); min ${questionCount} questions`}
                  </div>
                </div>
              </button>

              {uploadErrors.length > 0 && (
                <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-destructive">
                    <AlertCircle className="h-4 w-4" />
                    {uploadErrors.length} row(s) skipped due to validation
                    errors:
                  </div>
                  <ul className="text-xs text-destructive/90 space-y-0.5 max-h-24 overflow-y-auto pl-5 list-disc">
                    {uploadErrors.map((err) => (
                      <li key={`${err.row}-${err.message}`}>
                        Row {err.row}: {err.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {hasNewQuestions && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-medium text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>
                        {uploadedFileName}: {uploadedQuestions.length} valid
                        questions ready ({poolSplit.singleCount} single,{" "}
                        {poolSplit.multiCount} multi · Easy:{" "}
                        {poolSplit.easyCount}, Medium: {poolSplit.mediumCount},
                        Hard: {poolSplit.hardCount})
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary" className="gap-1">
                        <FileSpreadsheet className="h-3 w-3" />
                        Showing all {uploadedQuestions.length} questions
                      </Badge>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-xs text-muted-foreground"
                        onClick={resetUploadState}
                      >
                        <X className="h-3 w-3 mr-1" />
                        Clear
                      </Button>
                    </div>
                  </div>

                  {exceedsRequiredCount && (
                    <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-2.5 text-xs text-destructive flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>
                        Uploaded pool ({uploadedQuestions.length}) must have at
                        least {questionCount} questions to match this
                        exam&apos;s question count.
                      </span>
                    </div>
                  )}

                  {!poolSplit.valid && poolSplit.error && (
                    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>{poolSplit.error}</span>
                    </div>
                  )}

                  <div className="border rounded-lg overflow-hidden max-h-64 overflow-y-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-10">#</TableHead>
                          <TableHead>Question</TableHead>
                          <TableHead>Options</TableHead>
                          <TableHead className="w-24 text-center">
                            Difficulty
                          </TableHead>
                          <TableHead className="w-20 text-center">
                            Type
                          </TableHead>
                          <TableHead className="w-24 text-center">
                            Correct
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {uploadedQuestions.map((q, idx) => (
                          <TableRow
                            key={`${idx}-${q.questionText.slice(0, 20)}`}
                          >
                            <TableCell className="text-xs text-muted-foreground">
                              {idx + 1}
                            </TableCell>
                            <TableCell className="text-xs max-w-md whitespace-pre-wrap">
                              {q.questionText}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground space-y-0.5">
                              <div>
                                <span className="font-semibold">A:</span>{" "}
                                {q.optionA}
                              </div>
                              <div>
                                <span className="font-semibold">B:</span>{" "}
                                {q.optionB}
                              </div>
                              <div>
                                <span className="font-semibold">C:</span>{" "}
                                {q.optionC}
                              </div>
                              <div>
                                <span className="font-semibold">D:</span>{" "}
                                {q.optionD}
                              </div>
                              {q.optionE?.trim() && (
                                <div>
                                  <span className="font-semibold">E:</span>{" "}
                                  {q.optionE}
                                </div>
                              )}
                              {q.optionF?.trim() && (
                                <div>
                                  <span className="font-semibold">F:</span>{" "}
                                  {q.optionF}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="text-center">
                              <Badge
                                variant="outline"
                                className="text-[10px] capitalize"
                              >
                                {q.difficulty}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-center">
                              <Badge
                                variant={
                                  q.questionType === "multi"
                                    ? "default"
                                    : "secondary"
                                }
                                className="text-[10px] capitalize"
                              >
                                {q.questionType}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-center">
                              <Badge variant="outline" className="font-mono">
                                {q.correctOptions.join(", ")}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button
              onClick={handleSave}
              disabled={saving || hasInvalidUpload}
            >
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
