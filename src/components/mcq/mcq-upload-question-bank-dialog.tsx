"use client";

import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useState } from "react";
import { toast } from "sonner";
import { updateMcqQuestionBank } from "@/actions/admin/mcq";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  downloadMcqQuestionBankExcel,
  downloadMcqSampleTemplate,
  type McqParseError,
  type McqQuestionInput,
  parseMcqWorkbook,
  validateMcqPoolSplit,
} from "@/lib/mcq";

export type McqExistingQuestion = {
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

export function McqUploadQuestionBankDialog({
  examId,
  examTitle,
  questionCount,
  hasAttempts,
  currentQuestions,
}: {
  examId: string;
  examTitle: string;
  questionCount: number;
  hasAttempts: boolean;
  currentQuestions: McqExistingQuestion[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadedQuestions, setUploadedQuestions] = useState<
    McqQuestionInput[]
  >([]);
  const [uploadErrors, setUploadErrors] = useState<McqParseError[]>([]);
  const [uploadedFileName, setUploadedFileName] = useState("");
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const resetUploadState = () => {
    setUploadedQuestions([]);
    setUploadErrors([]);
    setUploadedFileName("");
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      resetUploadState();
    }
    setOpen(nextOpen);
  };

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    if (hasAttempts) {
      toast.error(
        "Cannot replace question bank because students have already attempted this exam.",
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
          `Loaded ${result.questions.length} valid question${result.questions.length === 1 ? "" : "s"} from ${file.name}.`,
        );
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to parse file. Please upload a valid .csv or .xlsx.");
    }
  };

  const poolSplit = validateMcqPoolSplit(uploadedQuestions, questionCount);
  const exceedsRequiredCount =
    uploadedQuestions.length > 0 && questionCount > uploadedQuestions.length;
  const canSave =
    !hasAttempts &&
    !saving &&
    uploadedQuestions.length > 0 &&
    !exceedsRequiredCount &&
    poolSplit.valid;

  const handleSave = async () => {
    if (uploadedQuestions.length === 0) {
      toast.error("Please upload a CSV or XLSX question bank.");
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
          "Question bank does not satisfy the 60% single / 40% multi split.",
      );
      return;
    }

    setSaving(true);
    try {
      const res = await updateMcqQuestionBank({
        examId,
        questions: uploadedQuestions,
      });
      if (res.success) {
        toast.success("Question bank updated successfully.");
        handleOpenChange(false);
        router.refresh();
      } else {
        toast.error(res.error || "Failed to update question bank.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="gap-1.5"
        onClick={() => setOpen(true)}
      >
        <Upload className="h-4 w-4" />
        Upload Question Bank
      </Button>

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-3xl max-h-[90vh] flex flex-col">
          <DialogHeader>
            <div className="flex flex-wrap items-start justify-between gap-3 pr-6">
              <div className="space-y-1">
                <DialogTitle>Upload Question Bank (CSV / XLSX)</DialogTitle>
                <DialogDescription>
                  Required columns:{" "}
                  <code className="font-mono text-xs">
                    question, option_a, option_b, option_c, option_d,
                    correct_option
                  </code>{" "}
                  (use <code className="font-mono text-xs">B</code> for single
                  or <code className="font-mono text-xs">A,C</code> for
                  multi-correct; optional{" "}
                  <code className="font-mono text-xs">question_type</code>).
                  Supports Markdown &amp; code snippets.
                </DialogDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {currentQuestions.length > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    onClick={() =>
                      downloadMcqQuestionBankExcel({
                        examTitle,
                        questions: currentQuestions,
                      })
                    }
                  >
                    <Download className="h-4 w-4" />
                    Download Current .xlsx
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={downloadMcqSampleTemplate}
                >
                  <Download className="h-4 w-4" />
                  Download Sample .xlsx
                </Button>
              </div>
            </div>
          </DialogHeader>

          <div className="space-y-4 overflow-y-auto pr-1 py-2">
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
              disabled={hasAttempts}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0] ?? null;
                handleFileChange(file);
              }}
              className="w-full border-2 border-dashed rounded-lg p-6 text-center hover:border-primary/60 hover:bg-muted/30 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <div className="flex flex-col items-center gap-2">
                <Upload className="h-7 w-7 text-muted-foreground" />
                <div className="text-sm font-medium">
                  {hasAttempts
                    ? "Question bank locked (students have already attempted)"
                    : "Click or drag & drop your .xlsx or .csv file here"}
                </div>
                <div className="text-xs text-muted-foreground">
                  Single-correct (e.g. B) &amp; Multi-correct (e.g. A,C) — 60%
                  single / 40% multi selected per student (min {questionCount}{" "}
                  questions)
                </div>
              </div>
            </button>

            {uploadErrors.length > 0 && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-destructive">
                  <AlertCircle className="h-4 w-4" />
                  {uploadErrors.length} row(s) skipped due to validation errors:
                </div>
                <ul className="text-xs text-destructive/90 space-y-0.5 max-h-28 overflow-y-auto pl-6 list-disc">
                  {uploadErrors.map((err) => (
                    <li key={`${err.row}-${err.message}`}>
                      Row {err.row}: {err.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {uploadedQuestions.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 font-medium text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      {uploadedFileName}: {uploadedQuestions.length} valid
                      questions ready ({poolSplit.singleCount} single,{" "}
                      {poolSplit.multiCount} multi)
                    </span>
                  </div>
                  <Badge variant="secondary" className="gap-1">
                    <FileSpreadsheet className="h-3 w-3" />
                    Showing all {uploadedQuestions.length} questions
                  </Badge>
                </div>

                {exceedsRequiredCount && (
                  <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-2.5 text-xs text-destructive flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>
                      Uploaded pool ({uploadedQuestions.length}) must have at
                      least {questionCount} questions to match this exam&apos;s
                      question count.
                    </span>
                  </div>
                )}

                {!poolSplit.valid && poolSplit.error && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{poolSplit.error}</span>
                  </div>
                )}

                <div className="border rounded-lg overflow-hidden max-h-72 overflow-y-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-12">#</TableHead>
                        <TableHead>Question</TableHead>
                        <TableHead>Options (A–D)</TableHead>
                        <TableHead className="w-20 text-center">Type</TableHead>
                        <TableHead className="w-28 text-center">
                          Correct
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {uploadedQuestions.map((q, idx) => (
                        <TableRow key={`${idx}-${q.questionText.slice(0, 20)}`}>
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

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="button" onClick={handleSave} disabled={!canSave}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save Question Bank
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
