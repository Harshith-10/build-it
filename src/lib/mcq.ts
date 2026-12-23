import * as XLSX from "xlsx";
import type {
  McqAssignedQuestionSlot,
  McqOptionKey,
  McqQuestionType,
} from "@/db/schema/mcq";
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
  const safeDurationMs = Math.max(1, durationMinutes) * 60 * 1000;
  const durationDeadlineMs = startedAtMs + safeDurationMs;
  const windowDeadlineMs = windowEndTime
    ? (windowEndTime instanceof Date
        ? windowEndTime
        : new Date(windowEndTime)
      ).getTime() + safeDurationMs
    : durationDeadlineMs;
  const deadlineMs = Math.min(durationDeadlineMs, windowDeadlineMs);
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

/**
 * Computes when an MCQ answer key unlocks across all assigned sections:
 * latest section endTime + exam duration + submission grace buffer.
 */
export function computeMcqAnswerReleaseTime({
  examEndTime,
  groupEndTimes = [],
  durationMinutes,
  graceMs = EXAM_SUBMISSION_GRACE_MS,
}: {
  examEndTime: Date | string | number;
  groupEndTimes?: Array<Date | string | number | null | undefined>;
  durationMinutes: number;
  graceMs?: number;
}): Date {
  const toMs = (value: Date | string | number) =>
    (value instanceof Date ? value : new Date(value)).getTime();

  const fallbackEndMs = toMs(examEndTime);
  const effectiveEndTimes =
    groupEndTimes.length > 0
      ? groupEndTimes.map((end) => (end != null ? toMs(end) : fallbackEndMs))
      : [fallbackEndMs];
  const latestEndMs = Math.max(...effectiveEndTimes);
  const safeDurationMs = Math.max(1, durationMinutes) * 60 * 1000;
  return new Date(latestEndMs + safeDurationMs + Math.max(0, graceMs));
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
  questionType: McqQuestionType;
  correctOption: McqOptionKey;
  correctOptions: McqOptionKey[];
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

export function sortMcqOptions(options: McqOptionKey[]): McqOptionKey[] {
  const unique = new Set(options);
  return VALID_OPTIONS.filter((opt) => unique.has(opt));
}

function normalizeHeader(header: unknown): string {
  return String(header ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function normalizeSingleOption(raw: unknown): McqOptionKey | null {
  const val = String(raw ?? "")
    .trim()
    .toUpperCase();

  if (val === "A" || val === "OPTION_A" || val === "1") return "A";
  if (val === "B" || val === "OPTION_B" || val === "2") return "B";
  if (val === "C" || val === "OPTION_C" || val === "3") return "C";
  if (val === "D" || val === "OPTION_D" || val === "4") return "D";
  return null;
}

function normalizeCorrectOptions(raw: unknown): McqOptionKey[] | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;

  const tokens = text
    .split(/[,;/|+&\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) return null;

  if (tokens.length === 1 && /^[A-Da-d]{2,4}$/.test(tokens[0])) {
    return sortMcqOptions(tokens[0].toUpperCase().split("") as McqOptionKey[]);
  }

  const parsed: McqOptionKey[] = [];
  for (const token of tokens) {
    const opt = normalizeSingleOption(token);
    if (!opt) return null;
    parsed.push(opt);
  }

  return sortMcqOptions(parsed);
}

function normalizeQuestionType(raw: string): McqQuestionType | null {
  const val = raw.trim().toLowerCase();
  if (!val) return null;
  if (val === "single" || val === "single_correct" || val === "scq") {
    return "single";
  }
  if (
    val === "multi" ||
    val === "multiple" ||
    val === "multi_correct" ||
    val === "multiple_correct" ||
    val === "msq"
  ) {
    return "multi";
  }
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
      "correct_options",
      "correct",
      "answer",
      "ans",
      "correct_answer",
    ]);
    const typeRaw = pickField(rowObj, ["question_type", "type", "mcq_type"]);
    const correctOptions = normalizeCorrectOptions(correctRaw);
    const explicitType = typeRaw ? normalizeQuestionType(typeRaw) : null;

    const rowNum = i + 1;
    const missing: string[] = [];
    if (!questionText) missing.push("question");
    if (!optionA) missing.push("option_a");
    if (!optionB) missing.push("option_b");
    if (!optionC) missing.push("option_c");
    if (!optionD) missing.push("option_d");
    if (!correctOptions || correctOptions.length === 0) {
      missing.push("correct_option (use A-D, or comma-separated like A,C)");
    }
    if (typeRaw && !explicitType) {
      missing.push("question_type (must be single or multi)");
    }
    if (
      explicitType === "single" &&
      correctOptions &&
      correctOptions.length > 1
    ) {
      missing.push("single question cannot have multiple correct options");
    }
    if (
      explicitType === "multi" &&
      correctOptions &&
      correctOptions.length < 2
    ) {
      missing.push("multi question must have at least 2 correct options");
    }

    if (missing.length > 0 || !correctOptions || correctOptions.length === 0) {
      errors.push({
        row: rowNum,
        message: `Invalid or missing: ${missing.join(", ")}`,
      });
      continue;
    }

    const questionType: McqQuestionType =
      explicitType ?? (correctOptions.length > 1 ? "multi" : "single");

    questions.push({
      questionText,
      optionA,
      optionB,
      optionC,
      optionD,
      questionType,
      correctOption: correctOptions[0],
      correctOptions,
    });
  }

  return { questions, errors };
}

const MCQ_WORKBOOK_HEADERS = [
  "question",
  "option_a",
  "option_b",
  "option_c",
  "option_d",
  "correct_option",
  "question_type",
];

function writeMcqQuestionsWorkbook(rows: unknown[][], fileName: string) {
  const ws = XLSX.utils.aoa_to_sheet([MCQ_WORKBOOK_HEADERS, ...rows]);
  ws["!cols"] = [
    { wch: 55 },
    { wch: 20 },
    { wch: 20 },
    { wch: 20 },
    { wch: 20 },
    { wch: 16 },
    { wch: 15 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "MCQ Questions");
  XLSX.writeFile(wb, fileName);
}

export function downloadMcqSampleTemplate() {
  const sampleRows = [
    [
      "What is the worst-case time complexity of Quicksort?",
      "O(n)",
      "O(n^2)",
      "O(n log n)",
      "O(log n)",
      "B",
      "single",
    ],
    [
      "What is the output of the following Python snippet?\n```python\nstack = [10, 20, 30]\nstack.pop()\nstack.append(40)\nprint(stack[-1])\n```",
      "20",
      "40",
      "30",
      "IndexError",
      "B",
      "single",
    ],
    [
      "Which traversal of a Binary Search Tree produces nodes in sorted order?",
      "Inorder",
      "Preorder",
      "Postorder",
      "Level order",
      "A",
      "single",
    ],
    [
      "Which of the following sorting algorithms are comparison-based and stable? (Select all that apply)",
      "Merge Sort",
      "Quick Sort",
      "Insertion Sort",
      "Heap Sort",
      "A,C",
      "multi",
    ],
    [
      "Which of the following data structures provide O(1) average lookup or amortized insert? (Select all that apply)",
      "Binary Search Tree",
      "Hash Table",
      "Linked List",
      "Dynamic Array (append)",
      "B,D",
      "multi",
    ],
  ];

  writeMcqQuestionsWorkbook(sampleRows, "mcq_question_bank_template.xlsx");
}

export function downloadMcqQuestionBankExcel({
  examTitle,
  questions,
}: {
  examTitle: string;
  questions: Array<{
    questionText: string;
    optionA: string;
    optionB: string;
    optionC: string;
    optionD: string;
    questionType?: string;
    correctOption: McqOptionKey | string;
    correctOptions?: Array<McqOptionKey | string>;
  }>;
}) {
  const rows = questions.map((q) => {
    const correct =
      q.correctOptions && q.correctOptions.length > 0
        ? q.correctOptions.join(",")
        : q.correctOption;
    return [
      q.questionText,
      q.optionA,
      q.optionB,
      q.optionC,
      q.optionD,
      correct,
      q.questionType ?? "single",
    ];
  });

  const safeTitle = examTitle.replace(/[^a-z0-9]/gi, "_");
  writeMcqQuestionsWorkbook(rows, `${safeTitle}_Question_Bank.xlsx`);
}

export function computeMcqSplitTargets(questionCount: number): {
  singleTarget: number;
  multiTarget: number;
} {
  const safeCount = Math.max(1, Math.floor(questionCount));
  const multiTarget = Math.round(safeCount * 0.4);
  const singleTarget = safeCount - multiTarget;
  return { singleTarget, multiTarget };
}

export function resolveQuestionType(q: {
  questionType?: string | null;
  correctOptions?: McqOptionKey[] | null;
}): McqQuestionType {
  if (q.questionType === "multi") return "multi";
  if (q.correctOptions && q.correctOptions.length > 1) return "multi";
  return "single";
}

export function validateMcqPoolSplit(
  questions: Array<{
    questionType?: string | null;
    correctOptions?: McqOptionKey[] | null;
  }>,
  questionCount: number,
): {
  valid: boolean;
  singleCount: number;
  multiCount: number;
  singleTarget: number;
  multiTarget: number;
  error?: string;
} {
  let singleCount = 0;
  let multiCount = 0;
  for (const q of questions) {
    if (resolveQuestionType(q) === "multi") multiCount += 1;
    else singleCount += 1;
  }

  const { singleTarget, multiTarget } = computeMcqSplitTargets(questionCount);
  if (singleCount < singleTarget || multiCount < multiTarget) {
    return {
      valid: false,
      singleCount,
      multiCount,
      singleTarget,
      multiTarget,
      error: `60/40 split requires at least ${singleTarget} single-correct and ${multiTarget} multi-correct questions (uploaded: ${singleCount} single, ${multiCount} multi).`,
    };
  }

  return {
    valid: true,
    singleCount,
    multiCount,
    singleTarget,
    multiTarget,
  };
}

export function normalizeMcqSelectedOptions(
  selectedOptions?: McqOptionKey[] | null,
  selectedOption?: McqOptionKey | null,
): McqOptionKey[] {
  const raw =
    selectedOptions && selectedOptions.length > 0
      ? selectedOptions
      : selectedOption
        ? [selectedOption]
        : [];
  return sortMcqOptions(raw);
}

export function resolveCorrectOptions(q: {
  correctOption: McqOptionKey;
  correctOptions?: McqOptionKey[] | null;
}): McqOptionKey[] {
  if (q.correctOptions && q.correctOptions.length > 0) {
    return sortMcqOptions(q.correctOptions);
  }
  return [q.correctOption];
}

export function scoreMcqQuestion({
  selectedOptions,
  correctOptions,
  marksPerQuestion,
}: {
  selectedOptions: McqOptionKey[];
  correctOptions: McqOptionKey[];
  marksPerQuestion: number;
}): {
  earnedMarks: number;
  isFullyCorrect: boolean;
  isPartiallyCorrect: boolean;
  hasWrongSelection: boolean;
} {
  if (correctOptions.length === 0 || selectedOptions.length === 0) {
    return {
      earnedMarks: 0,
      isFullyCorrect: false,
      isPartiallyCorrect: false,
      hasWrongSelection: false,
    };
  }

  const correctSet = new Set(correctOptions);
  const uniqueSelected = Array.from(new Set(selectedOptions));
  const hasWrongSelection = uniqueSelected.some((opt) => !correctSet.has(opt));

  if (hasWrongSelection) {
    return {
      earnedMarks: 0,
      isFullyCorrect: false,
      isPartiallyCorrect: false,
      hasWrongSelection: true,
    };
  }

  const matchedCount = uniqueSelected.length;
  const isFullyCorrect = matchedCount === correctSet.size;
  const earnedMarks = isFullyCorrect
    ? marksPerQuestion
    : Number(((marksPerQuestion * matchedCount) / correctSet.size).toFixed(2));

  return {
    earnedMarks,
    isFullyCorrect,
    isPartiallyCorrect: !isFullyCorrect && matchedCount > 0,
    hasWrongSelection: false,
  };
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
  questions: Array<{
    id: string;
    questionOrder: number;
    questionType?: string | null;
    correctOptions?: McqOptionKey[] | null;
  }>,
  questionCount: number,
  shuffleMode: McqShuffleMode,
): McqAssignedQuestionSlot[] {
  const sorted = [...questions].sort(
    (a, b) => a.questionOrder - b.questionOrder,
  );
  const targetCount = Math.min(Math.max(1, questionCount), sorted.length);
  const { singleTarget, multiTarget } = computeMcqSplitTargets(targetCount);

  const singlePool = sorted.filter((q) => resolveQuestionType(q) === "single");
  const multiPool = sorted.filter((q) => resolveQuestionType(q) === "multi");

  const pickedSingle = shuffleArray(singlePool).slice(
    0,
    Math.min(singleTarget, singlePool.length),
  );
  const pickedMulti = shuffleArray(multiPool).slice(
    0,
    Math.min(multiTarget, multiPool.length),
  );

  const pickedIds = new Set([
    ...pickedSingle.map((q) => q.id),
    ...pickedMulti.map((q) => q.id),
  ]);
  const sampled = [...pickedSingle, ...pickedMulti];

  // Safety backfill if a legacy question bank doesn't have enough of one type
  if (sampled.length < targetCount) {
    const remaining = shuffleArray(sorted.filter((q) => !pickedIds.has(q.id)));
    sampled.push(...remaining.slice(0, targetCount - sampled.length));
  }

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
