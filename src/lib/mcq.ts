import * as XLSX from "xlsx";
import type { McqAssignedQuestionSlot, McqOptionKey } from "@/db/schema/mcq";
import { EXAM_SUBMISSION_GRACE_MS, type ExamTimingSnapshot } from "@/lib/exam";

export function buildMcqTimingSnapshot({
  startedAt,
  durationMinutes,
  windowEndTime,
  now = new Date(),
  graceMs = EXAM_SUBMISSION_GRACE_MS,
}: {
  startedAt: Date | string | number | null | undefined;
  durationMinutes: number;
  windowEndTime?: Date | string | number | null;
  now?: Date;
  graceMs?: number;
}): ExamTimingSnapshot | null {
  if (!startedAt) return null;
  const startedAtMs = (
    startedAt instanceof Date ? startedAt : new Date(startedAt)
  ).getTime();
  const durationDeadlineMs =
    startedAtMs + Math.max(1, durationMinutes) * 60 * 1000;
  const windowEndMs = windowEndTime
    ? (windowEndTime instanceof Date
        ? windowEndTime
        : new Date(windowEndTime)
      ).getTime()
    : durationDeadlineMs;
  const deadlineMs = Math.min(durationDeadlineMs, windowEndMs);
  const graceDeadlineMs = deadlineMs + Math.max(0, graceMs);
  const serverNowMs = now.getTime();
  const remainingMs = deadlineMs - serverNowMs;
  const graceRemainingMs = graceDeadlineMs - serverNowMs;

  return {
    serverNowMs,
    startedAtMs,
    deadlineMs,
    graceDeadlineMs,
    remainingMs,
    graceRemainingMs,
    phase:
      remainingMs > 0
        ? "before_deadline"
        : graceRemainingMs >= 0
          ? "grace_window"
          : "expired",
  };
}

export type McqShuffleMode =
  | "both"
  | "questions_only"
  | "options_only"
  | "none";

export interface McqQuestionInput {
  questionText: string;
  optionA: string;
  optionB: string;
  optionC: string;
  optionD: string;
  correctOption: McqOptionKey;
}

export interface McqParseError {
  row: number;
  message: string;
}

export interface McqParseResult {
  questions: McqQuestionInput[];
  errors: McqParseError[];
}

const VALID_OPTIONS: McqOptionKey[] = ["A", "B", "C", "D"];

function normalizeHeader(header: unknown): string {
  return String(header ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function normalizeCorrectOption(raw: unknown): McqOptionKey | null {
  const val = String(raw ?? "")
    .trim()
    .toUpperCase();

  if (val === "A" || val === "OPTION_A" || val === "1") return "A";
  if (val === "B" || val === "OPTION_B" || val === "2") return "B";
  if (val === "C" || val === "OPTION_C" || val === "3") return "C";
  if (val === "D" || val === "OPTION_D" || val === "4") return "D";
  return null;
}

function pickField(
  rowObj: Record<string, unknown>,
  candidates: string[],
): string {
  for (const key of candidates) {
    if (key in rowObj && rowObj[key] !== undefined && rowObj[key] !== null) {
      return String(rowObj[key]).trim();
    }
  }
  return "";
}

export function parseMcqWorkbook(buffer: ArrayBuffer): McqParseResult {
  const workbook = XLSX.read(buffer, { type: "array" });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    return {
      questions: [],
      errors: [{ row: 1, message: "No worksheet found in file." }],
    };
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: "",
    blankrows: false,
  });

  if (rawRows.length < 2) {
    return {
      questions: [],
      errors: [
        {
          row: 1,
          message:
            "File must contain a header row and at least one question row.",
        },
      ],
    };
  }

  const headers = rawRows[0].map(normalizeHeader);
  const questions: McqQuestionInput[] = [];
  const errors: McqParseError[] = [];

  for (let i = 1; i < rawRows.length; i++) {
    const rowValues = rawRows[i];
    if (
      !rowValues ||
      rowValues.every((cell) => String(cell ?? "").trim() === "")
    ) {
      continue;
    }

    const rowObj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      if (h) rowObj[h] = rowValues[idx];
    });

    const questionText = pickField(rowObj, [
      "question",
      "question_text",
      "questiontext",
      "prompt",
    ]);
    const optionA = pickField(rowObj, ["option_a", "optiona", "a"]);
    const optionB = pickField(rowObj, ["option_b", "optionb", "b"]);
    const optionC = pickField(rowObj, ["option_c", "optionc", "c"]);
    const optionD = pickField(rowObj, ["option_d", "optiond", "d"]);
    const correctRaw = pickField(rowObj, [
      "correct_option",
      "correct",
      "answer",
      "ans",
      "correct_answer",
    ]);
    const correctOption = normalizeCorrectOption(correctRaw);

    const rowNum = i + 1;
    const missing: string[] = [];
    if (!questionText) missing.push("question");
    if (!optionA) missing.push("option_a");
    if (!optionB) missing.push("option_b");
    if (!optionC) missing.push("option_c");
    if (!optionD) missing.push("option_d");
    if (!correctOption) {
      missing.push("correct_option (must be A, B, C, or D)");
    }

    if (missing.length > 0 || !correctOption) {
      errors.push({
        row: rowNum,
        message: `Invalid or missing: ${missing.join(", ")}`,
      });
      continue;
    }

    questions.push({
      questionText,
      optionA,
      optionB,
      optionC,
      optionD,
      correctOption,
    });
  }

  return { questions, errors };
}

export function downloadMcqSampleTemplate() {
  const headers = [
    "question",
    "option_a",
    "option_b",
    "option_c",
    "option_d",
    "correct_option",
  ];
  const sampleRows = [
    [
      "What is the worst-case time complexity of Quicksort?",
      "O(n)",
      "O(n^2)",
      "O(n log n)",
      "O(log n)",
      "B",
    ],
    [
      "What is the output of the following Python snippet?\n```python\nstack = [10, 20, 30]\nstack.pop()\nstack.append(40)\nprint(stack[-1])\n```",
      "20",
      "40",
      "30",
      "IndexError",
      "B",
    ],
    [
      "Which traversal of a Binary Search Tree produces nodes in sorted order?",
      "Inorder",
      "Preorder",
      "Postorder",
      "Level order",
      "A",
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
  ws["!cols"] = [
    { wch: 55 },
    { wch: 20 },
    { wch: 20 },
    { wch: 20 },
    { wch: 20 },
    { wch: 16 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "MCQ Questions");
  XLSX.writeFile(wb, "mcq_question_bank_template.xlsx");
}

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function buildAssignedMcqSlots(
  questions: Array<{ id: string; questionOrder: number }>,
  questionCount: number,
  shuffleMode: McqShuffleMode,
): McqAssignedQuestionSlot[] {
  const sorted = [...questions].sort(
    (a, b) => a.questionOrder - b.questionOrder,
  );
  const targetCount = Math.min(Math.max(1, questionCount), sorted.length);

  // Sample Random N questions
  const sampled =
    targetCount < sorted.length
      ? shuffleArray(sorted).slice(0, targetCount)
      : [...sorted];

  const shouldShuffleQuestions =
    shuffleMode === "both" || shuffleMode === "questions_only";
  const shouldShuffleOptions =
    shuffleMode === "both" || shuffleMode === "options_only";

  const orderedQuestions = shouldShuffleQuestions
    ? shuffleArray(sampled)
    : sampled.sort((a, b) => a.questionOrder - b.questionOrder);

  return orderedQuestions.map((q) => ({
    questionId: q.id,
    optionOrder: shouldShuffleOptions
      ? shuffleArray(VALID_OPTIONS)
      : [...VALID_OPTIONS],
  }));
}

export function deriveMcqExamStatus(
  startTime: Date | string | null | undefined,
  endTime: Date | string | null | undefined,
  now = new Date(),
): "upcoming" | "active" | "ended" {
  if (!startTime || !endTime) return "upcoming";
  const start = startTime instanceof Date ? startTime : new Date(startTime);
  const end = endTime instanceof Date ? endTime : new Date(endTime);
  if (now < start) return "upcoming";
  if (now <= end) return "active";
  return "ended";
}

export function formatMcqShuffleMode(mode: McqShuffleMode | string): string {
  switch (mode) {
    case "both":
      return "Both Questions & Options";
    case "questions_only":
      return "Only Questions";
    case "options_only":
      return "Only Options";
    case "none":
      return "No Shuffle";
    default:
      return mode;
  }
}

export function downloadMcqResultsExcel({
  examTitle,
  rows,
}: {
  examTitle: string;
  rows: Array<{
    rollNo: string | null;
    name: string;
    email: string;
    groupName?: string | null;
    status: string;
    correctCount: number;
    totalQuestions: number;
    score: number;
    totalMarks: number;
    malpracticeCount: number;
    isTerminated: boolean;
    completedAt: Date | string | null;
  }>;
}) {
  const headers = [
    "#",
    "Roll No.",
    "Student Name",
    "Email",
    "Section",
    "Status",
    "Correct",
    "Total Questions",
    "Score",
    "Total Marks",
    "Malpractice",
    "Terminated",
    "Completed At",
  ];

  const dataRows = rows.map((r, idx) => [
    idx + 1,
    r.rollNo ?? "-",
    r.name,
    r.email,
    r.groupName ?? "-",
    r.status,
    r.correctCount,
    r.totalQuestions,
    r.score,
    r.totalMarks,
    r.malpracticeCount,
    r.isTerminated ? "Yes" : "No",
    r.completedAt ? new Date(r.completedAt).toLocaleString() : "-",
  ]);

  const ws = XLSX.utils.aoa_to_sheet([headers, ...dataRows]);
  ws["!cols"] = [
    { wch: 6 },
    { wch: 15 },
    { wch: 24 },
    { wch: 28 },
    { wch: 16 },
    { wch: 14 },
    { wch: 10 },
    { wch: 15 },
    { wch: 10 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 22 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "MCQ Results");
  const safeTitle = examTitle.replace(/[^a-z0-9]/gi, "_");
  XLSX.writeFile(wb, `${safeTitle}_MCQ_Results.xlsx`);
}
