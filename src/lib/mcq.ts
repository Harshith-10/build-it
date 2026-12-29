import * as XLSX from "xlsx";
import type {
  McqAssignedQuestionSlot,
  McqDifficulty,
  McqOptionKey,
  McqQuestionType,
  McqStrategyConfig,
  McqStrategyType,
} from "@/db/schema/mcq";
import {
  EXAM_SUBMISSION_GRACE_MS,
  type ExamTimingSnapshot,
  getExpiredAssignmentCompletedAt,
} from "@/lib/exam";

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

/**
 * Returns the effective completion timestamp if an `in_progress` MCQ attempt
 * has passed its deadline (capped by `windowEndTime`) plus grace period, or
 * `null` if the student may still be actively attempting the exam.
 */
export function getExpiredMcqAttemptCompletedAt({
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
}): Date | null {
  if (startedAt) {
    const timing = buildMcqTimingSnapshot({
      startedAt,
      durationMinutes,
      windowEndTime,
      now,
      graceMs,
    });
    if (timing?.phase === "expired") {
      return new Date(Math.min(timing.graceDeadlineMs, now.getTime()));
    }
    return null;
  }

  return getExpiredAssignmentCompletedAt({
    startedAt: null,
    durationMinutes,
    fallbackEndTime: windowEndTime,
    now,
    graceMs,
  });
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
  optionE?: string | null;
  optionF?: string | null;
  difficulty: McqDifficulty;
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

const VALID_OPTIONS: McqOptionKey[] = ["A", "B", "C", "D", "E", "F"];

export function sortMcqOptions(options: McqOptionKey[]): McqOptionKey[] {
  const unique = new Set(options);
  return VALID_OPTIONS.filter((opt) => unique.has(opt));
}

export function getPresentMcqOptionKeys(q: {
  optionE?: string | null;
  optionF?: string | null;
}): McqOptionKey[] {
  const keys: McqOptionKey[] = ["A", "B", "C", "D"];
  if (q.optionE?.trim()) keys.push("E");
  if (q.optionF?.trim()) keys.push("F");
  return keys;
}

export function resolveMcqDifficulty(
  raw: string | null | undefined,
): McqDifficulty {
  const val = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (val === "easy") return "easy";
  if (val === "hard") return "hard";
  return "medium";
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
  if (val === "E" || val === "OPTION_E" || val === "5") return "E";
  if (val === "F" || val === "OPTION_F" || val === "6") return "F";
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

  if (tokens.length === 1 && /^[A-Fa-f]{2,6}$/.test(tokens[0])) {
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

function normalizeDifficultyInput(raw: string): McqDifficulty | null {
  const val = raw.trim().toLowerCase();
  if (val === "easy") return "easy";
  if (val === "medium") return "medium";
  if (val === "hard") return "hard";
  return null;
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
    const optionE = pickField(rowObj, ["option_e", "optione", "e"]);
    const optionF = pickField(rowObj, ["option_f", "optionf", "f"]);
    const correctRaw = pickField(rowObj, [
      "correct_option",
      "correct_options",
      "correct",
      "answer",
      "ans",
      "correct_answer",
    ]);
    const typeRaw = pickField(rowObj, ["question_type", "type", "mcq_type"]);
    const difficultyRaw = pickField(rowObj, [
      "difficulty_level",
      "difficultylevel",
      "difficulty",
      "level",
    ]);
    const correctOptions = normalizeCorrectOptions(correctRaw);
    const explicitType = typeRaw ? normalizeQuestionType(typeRaw) : null;
    const difficulty = normalizeDifficultyInput(difficultyRaw);

    const rowNum = i + 1;
    const missing: string[] = [];
    if (!questionText) missing.push("question");
    if (!optionA) missing.push("option_a");
    if (!optionB) missing.push("option_b");
    if (!optionC) missing.push("option_c");
    if (!optionD) missing.push("option_d");
    if (!difficulty) {
      missing.push("difficulty_level (must be easy, medium, or hard)");
    }
    if (!correctOptions || correctOptions.length === 0) {
      missing.push("correct_option (use A-F, or comma-separated like A,C)");
    } else {
      if (correctOptions.includes("E") && !optionE) {
        missing.push("correct_option references E but option_e is empty");
      }
      if (correctOptions.includes("F") && !optionF) {
        missing.push("correct_option references F but option_f is empty");
      }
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

    if (
      missing.length > 0 ||
      !difficulty ||
      !correctOptions ||
      correctOptions.length === 0
    ) {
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
      optionE: optionE || null,
      optionF: optionF || null,
      difficulty,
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
  "option_e",
  "option_f",
  "correct_option",
  "question_type",
  "difficulty_level",
];

function writeMcqQuestionsWorkbook(rows: unknown[][], fileName: string) {
  const ws = XLSX.utils.aoa_to_sheet([MCQ_WORKBOOK_HEADERS, ...rows]);
  ws["!cols"] = [
    { wch: 55 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
    { wch: 15 },
    { wch: 16 },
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
      "",
      "",
      "B",
      "single",
      "easy",
    ],
    [
      "What is the output of the following Python snippet?\n```python\nstack = [10, 20, 30]\nstack.pop()\nstack.append(40)\nprint(stack[-1])\n```",
      "20",
      "40",
      "30",
      "IndexError",
      "None",
      "",
      "B",
      "single",
      "medium",
    ],
    [
      "Which traversal of a Binary Search Tree produces nodes in sorted order?",
      "Inorder",
      "Preorder",
      "Postorder",
      "Level order",
      "",
      "",
      "A",
      "single",
      "easy",
    ],
    [
      "Which of the following sorting algorithms are comparison-based and stable? (Select all that apply)",
      "Merge Sort",
      "Quick Sort",
      "Insertion Sort",
      "Heap Sort",
      "Timsort",
      "Selection Sort",
      "A,C,E",
      "multi",
      "hard",
    ],
    [
      "Which of the following data structures provide O(1) average lookup or amortized insert? (Select all that apply)",
      "Binary Search Tree",
      "Hash Table",
      "Linked List",
      "Dynamic Array (append)",
      "AVL Tree",
      "",
      "B,D",
      "multi",
      "medium",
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
    optionE?: string | null;
    optionF?: string | null;
    difficulty?: McqDifficulty | string;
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
      q.optionE ?? "",
      q.optionF ?? "",
      correct,
      q.questionType ?? "single",
      resolveMcqDifficulty(q.difficulty),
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
    difficulty?: string | null;
  }>,
  questionCount: number,
  strategyType: McqStrategyType = "random_n",
  strategyConfig?: McqStrategyConfig | null,
): {
  valid: boolean;
  singleCount: number;
  multiCount: number;
  singleTarget: number;
  multiTarget: number;
  easyCount: number;
  mediumCount: number;
  hardCount: number;
  error?: string;
} {
  let singleCount = 0;
  let multiCount = 0;
  let easyCount = 0;
  let mediumCount = 0;
  let hardCount = 0;

  for (const q of questions) {
    if (resolveQuestionType(q) === "multi") multiCount += 1;
    else singleCount += 1;

    const diff = resolveMcqDifficulty(q.difficulty);
    if (diff === "easy") easyCount += 1;
    else if (diff === "hard") hardCount += 1;
    else mediumCount += 1;
  }

  const easyTarget = Math.max(0, Math.floor(strategyConfig?.easy ?? 0));
  const mediumTarget = Math.max(0, Math.floor(strategyConfig?.medium ?? 0));
  const hardTarget = Math.max(0, Math.floor(strategyConfig?.hard ?? 0));

  const requiredTotal =
    strategyType === "difficulty_mix"
      ? easyTarget + mediumTarget + hardTarget
      : Math.max(1, Math.floor(questionCount));

  const { singleTarget, multiTarget } = computeMcqSplitTargets(
    Math.max(1, requiredTotal),
  );

  if (requiredTotal < 1) {
    return {
      valid: false,
      singleCount,
      multiCount,
      singleTarget,
      multiTarget,
      easyCount,
      mediumCount,
      hardCount,
      error:
        strategyType === "difficulty_mix"
          ? "Total Easy + Medium + Hard question count must be at least 1."
          : "Number of questions must be at least 1.",
    };
  }

  if (questions.length < requiredTotal) {
    return {
      valid: false,
      singleCount,
      multiCount,
      singleTarget,
      multiTarget,
      easyCount,
      mediumCount,
      hardCount,
      error: `Uploaded pool (${questions.length}) must have at least ${requiredTotal} questions.`,
    };
  }

  if (strategyType === "difficulty_mix") {
    const shortages: string[] = [];
    if (easyCount < easyTarget) {
      shortages.push(`Easy: need ${easyTarget}, uploaded ${easyCount}`);
    }
    if (mediumCount < mediumTarget) {
      shortages.push(`Medium: need ${mediumTarget}, uploaded ${mediumCount}`);
    }
    if (hardCount < hardTarget) {
      shortages.push(`Hard: need ${hardTarget}, uploaded ${hardCount}`);
    }
    if (shortages.length > 0) {
      return {
        valid: false,
        singleCount,
        multiCount,
        singleTarget,
        multiTarget,
        easyCount,
        mediumCount,
        hardCount,
        error: `Not enough questions by difficulty (${shortages.join("; ")}).`,
      };
    }
  }

  return {
    valid: true,
    singleCount,
    multiCount,
    singleTarget,
    multiTarget,
    easyCount,
    mediumCount,
    hardCount,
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

export function stripMcqMultiSelectHint(questionText: string): string {
  return questionText
    .replace(
      /\s*\((?:select|choose|pick|mark)\s+(?:all|more\s+than\s+one|multiple)(?:\s+[^)]*)?\)\.?/gi,
      "",
    )
    .replace(/[ \t]+\n/g, "\n")
    .trim();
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

function pickPreferredTypeMix<
  T extends {
    id: string;
    questionType?: string | null;
    correctOptions?: McqOptionKey[] | null;
  },
>(candidates: T[], targetCount: number): T[] {
  if (targetCount <= 0 || candidates.length === 0) return [];
  const safeTarget = Math.min(targetCount, candidates.length);
  const { singleTarget, multiTarget } = computeMcqSplitTargets(safeTarget);

  const singlePool = candidates.filter(
    (q) => resolveQuestionType(q) === "single",
  );
  const multiPool = candidates.filter(
    (q) => resolveQuestionType(q) === "multi",
  );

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

  if (sampled.length < safeTarget) {
    const remaining = shuffleArray(
      candidates.filter((q) => !pickedIds.has(q.id)),
    );
    sampled.push(...remaining.slice(0, safeTarget - sampled.length));
  }

  return sampled;
}

export function buildAssignedMcqSlots(
  questions: Array<{
    id: string;
    questionOrder: number;
    questionType?: string | null;
    correctOptions?: McqOptionKey[] | null;
    difficulty?: string | null;
    optionE?: string | null;
    optionF?: string | null;
  }>,
  questionCount: number,
  shuffleMode: McqShuffleMode,
  strategyType: McqStrategyType = "random_n",
  strategyConfig?: McqStrategyConfig | null,
): McqAssignedQuestionSlot[] {
  const sorted = [...questions].sort(
    (a, b) => a.questionOrder - b.questionOrder,
  );

  let sampled: typeof sorted = [];
  if (strategyType === "difficulty_mix" && strategyConfig) {
    const easyTarget = Math.max(0, Math.floor(strategyConfig.easy ?? 0));
    const mediumTarget = Math.max(0, Math.floor(strategyConfig.medium ?? 0));
    const hardTarget = Math.max(0, Math.floor(strategyConfig.hard ?? 0));

    const easyPool = sorted.filter(
      (q) => resolveMcqDifficulty(q.difficulty) === "easy",
    );
    const mediumPool = sorted.filter(
      (q) => resolveMcqDifficulty(q.difficulty) === "medium",
    );
    const hardPool = sorted.filter(
      (q) => resolveMcqDifficulty(q.difficulty) === "hard",
    );

    sampled = [
      ...pickPreferredTypeMix(easyPool, easyTarget),
      ...pickPreferredTypeMix(mediumPool, mediumTarget),
      ...pickPreferredTypeMix(hardPool, hardTarget),
    ];
  } else {
    const targetCount = Math.min(Math.max(1, questionCount), sorted.length);
    sampled = pickPreferredTypeMix(sorted, targetCount);
  }

  const shouldShuffleQuestions =
    shuffleMode === "both" || shuffleMode === "questions_only";
  const shouldShuffleOptions =
    shuffleMode === "both" || shuffleMode === "options_only";

  const orderedQuestions = shouldShuffleQuestions
    ? shuffleArray(sampled)
    : sampled.sort((a, b) => a.questionOrder - b.questionOrder);

  return orderedQuestions.map((q) => {
    const presentOptions = getPresentMcqOptionKeys(q);
    return {
      questionId: q.id,
      optionOrder: shouldShuffleOptions
        ? shuffleArray(presentOptions)
        : presentOptions,
    };
  });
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
