export type CodingPartStrategyType =
  | "random_n"
  | "fixed_set"
  | "difficulty_mix";

export interface CodingAssessmentPart {
  id: string;
  title: string;
  collectionIds: string[];
  strategyType: CodingPartStrategyType;
  count?: number;
  questionIds?: string[];
  easy?: number;
  medium?: number;
  hard?: number;
  easyMarks?: number;
  mediumMarks?: number;
  hardMarks?: number;
  totalMarks: number;
}

export interface ExternalIndividualAssignment {
  studentId: string;
  facultyId?: string | null;
}

export interface MultiPartStrategyConfig {
  parts: CodingAssessmentPart[];
  collectionIds: string[];
  individualAssignments?: ExternalIndividualAssignment[];
  attendancePostedScopes?: string[];
}

export interface AssignedExamPartQuestion {
  questionId: string;
  maxMarks: number;
}

export interface AssignedExamPart {
  partId: string;
  title: string;
  strategyType: CodingPartStrategyType;
  totalMarks: number;
  questions: AssignedExamPartQuestion[];
}

export function roundMarks(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function isExternalBestOfOnePart(
  part: { title?: string },
  partIndex: number,
  isExternalAssessment = false,
): boolean {
  if (!isExternalAssessment) return false;
  const normalizedTitle = (part.title || "").trim().toLowerCase();
  return partIndex === 1 || /^part[\s_-]*b$/.test(normalizedTitle);
}

export function computePartQuestionCount(part: CodingAssessmentPart): number {
  if (part.strategyType === "random_n") {
    return Math.max(0, Math.floor(Number(part.count) || 0));
  }
  if (part.strategyType === "fixed_set") {
    return Array.isArray(part.questionIds) ? part.questionIds.length : 0;
  }
  if (part.strategyType === "difficulty_mix") {
    const easy = Math.max(0, Math.floor(Number(part.easy) || 0));
    const medium = Math.max(0, Math.floor(Number(part.medium) || 0));
    const hard = Math.max(0, Math.floor(Number(part.hard) || 0));
    return easy + medium + hard;
  }
  return 0;
}

export function computeDifficultyMixTotalMarks(part: {
  easy?: number;
  medium?: number;
  hard?: number;
  easyMarks?: number;
  mediumMarks?: number;
  hardMarks?: number;
}): number {
  const easy = Math.max(0, Math.floor(Number(part.easy) || 0));
  const medium = Math.max(0, Math.floor(Number(part.medium) || 0));
  const hard = Math.max(0, Math.floor(Number(part.hard) || 0));
  const easyMarks = Math.max(0, Number(part.easyMarks) || 0);
  const mediumMarks = Math.max(0, Number(part.mediumMarks) || 0);
  const hardMarks = Math.max(0, Number(part.hardMarks) || 0);

  return roundMarks(easy * easyMarks + medium * mediumMarks + hard * hardMarks);
}

export function computePartTotalMarks(part: CodingAssessmentPart): number {
  if (part.strategyType === "difficulty_mix") {
    return computeDifficultyMixTotalMarks(part);
  }
  return roundMarks(Math.max(0, Number(part.totalMarks) || 0));
}

export function computeExamTotalMarksFromParts(
  parts: CodingAssessmentPart[],
): number {
  return roundMarks(
    parts.reduce((sum, part) => sum + computePartTotalMarks(part), 0),
  );
}

export function validateDifficultyMarksConstraint(
  easyMarks: number,
  mediumMarks: number,
  hardMarks: number,
): string | null {
  if (
    !Number.isFinite(easyMarks) ||
    !Number.isFinite(mediumMarks) ||
    !Number.isFinite(hardMarks) ||
    easyMarks < 0 ||
    mediumMarks < 0 ||
    hardMarks < 0
  ) {
    return "Marks for Easy, Medium, and Hard must be non-negative numbers.";
  }

  if (!(easyMarks <= mediumMarks && mediumMarks <= hardMarks)) {
    return "Difficulty marks must satisfy: Easy <= Medium <= Hard.";
  }

  return null;
}

export function validateCodingAssessmentParts(rawParts: CodingAssessmentPart[]):
  | {
      valid: true;
      normalizedParts: CodingAssessmentPart[];
      totalMarks: number;
      allCollectionIds: string[];
    }
  | { valid: false; error: string } {
  if (!Array.isArray(rawParts) || rawParts.length === 0) {
    return { valid: false, error: "At least one part is required." };
  }

  const normalizedParts: CodingAssessmentPart[] = [];
  const allCollectionIds = new Set<string>();
  const fixedQuestionOwner = new Map<string, string>();

  for (let i = 0; i < rawParts.length; i++) {
    const raw = rawParts[i];
    const label = raw.title?.trim() || `Part ${i + 1}`;

    if (!raw.title || !raw.title.trim()) {
      return {
        valid: false,
        error: `Part ${i + 1} must have a name.`,
      };
    }

    const collectionIds = Array.from(
      new Set(
        (raw.collectionIds || []).filter(
          (id): id is string => typeof id === "string" && Boolean(id.trim()),
        ),
      ),
    );

    if (collectionIds.length === 0) {
      return {
        valid: false,
        error: `"${label}" must have at least one collection selected.`,
      };
    }

    for (const cid of collectionIds) {
      allCollectionIds.add(cid);
    }

    if (raw.strategyType === "random_n") {
      const count = Math.floor(Number(raw.count) || 0);
      const totalMarks = roundMarks(Number(raw.totalMarks) || 0);

      if (count < 1) {
        return {
          valid: false,
          error: `"${label}" must have at least 1 question.`,
        };
      }
      if (totalMarks <= 0) {
        return {
          valid: false,
          error: `"${label}" must have total marks greater than 0.`,
        };
      }

      normalizedParts.push({
        id: raw.id || `part-${i + 1}`,
        title: label,
        collectionIds,
        strategyType: "random_n",
        count,
        totalMarks,
      });
    } else if (raw.strategyType === "fixed_set") {
      const questionIds = Array.from(
        new Set(
          (raw.questionIds || []).filter(
            (id): id is string => typeof id === "string" && Boolean(id.trim()),
          ),
        ),
      );
      const totalMarks = roundMarks(Number(raw.totalMarks) || 0);

      if (questionIds.length < 1) {
        return {
          valid: false,
          error: `"${label}" must have at least 1 fixed question selected.`,
        };
      }
      if (totalMarks <= 0) {
        return {
          valid: false,
          error: `"${label}" must have total marks greater than 0.`,
        };
      }

      for (const qId of questionIds) {
        const prevPart = fixedQuestionOwner.get(qId);
        if (prevPart) {
          return {
            valid: false,
            error: `A fixed question in "${label}" is already selected in "${prevPart}". Duplicate questions across parts are not allowed.`,
          };
        }
        fixedQuestionOwner.set(qId, label);
      }

      normalizedParts.push({
        id: raw.id || `part-${i + 1}`,
        title: label,
        collectionIds,
        strategyType: "fixed_set",
        questionIds,
        totalMarks,
      });
    } else if (raw.strategyType === "difficulty_mix") {
      const easy = Math.max(0, Math.floor(Number(raw.easy) || 0));
      const medium = Math.max(0, Math.floor(Number(raw.medium) || 0));
      const hard = Math.max(0, Math.floor(Number(raw.hard) || 0));

      const easyMarks = Number(raw.easyMarks ?? 0);
      const mediumMarks = Number(raw.mediumMarks ?? 0);
      const hardMarks = Number(raw.hardMarks ?? 0);

      if (easy + medium + hard < 1) {
        return {
          valid: false,
          error: `"${label}" must include at least 1 question across Easy, Medium, or Hard.`,
        };
      }

      const constraintError = validateDifficultyMarksConstraint(
        easyMarks,
        mediumMarks,
        hardMarks,
      );
      if (constraintError) {
        return {
          valid: false,
          error: `"${label}": ${constraintError}`,
        };
      }

      const computedTotal = computeDifficultyMixTotalMarks({
        easy,
        medium,
        hard,
        easyMarks,
        mediumMarks,
        hardMarks,
      });

      if (computedTotal <= 0) {
        return {
          valid: false,
          error: `"${label}" must have total marks greater than 0.`,
        };
      }

      normalizedParts.push({
        id: raw.id || `part-${i + 1}`,
        title: label,
        collectionIds,
        strategyType: "difficulty_mix",
        easy,
        medium,
        hard,
        easyMarks: roundMarks(easyMarks),
        mediumMarks: roundMarks(mediumMarks),
        hardMarks: roundMarks(hardMarks),
        totalMarks: computedTotal,
      });
    } else {
      return {
        valid: false,
        error: `"${label}" has an unsupported selection mode.`,
      };
    }
  }

  return {
    valid: true,
    normalizedParts,
    totalMarks: computeExamTotalMarksFromParts(normalizedParts),
    allCollectionIds: Array.from(allCollectionIds),
  };
}

export function getMultiPartStrategyParts(
  strategyType: string,
  strategyConfig: unknown,
): CodingAssessmentPart[] | null {
  if (
    strategyType !== "multi_part" ||
    !strategyConfig ||
    typeof strategyConfig !== "object" ||
    Array.isArray(strategyConfig)
  ) {
    return null;
  }

  const record = strategyConfig as { parts?: unknown };
  if (!Array.isArray(record.parts)) {
    return null;
  }

  return record.parts as CodingAssessmentPart[];
}

export function getIndividualAssignmentsFromConfig(
  strategyConfig: unknown,
): ExternalIndividualAssignment[] {
  if (
    !strategyConfig ||
    typeof strategyConfig !== "object" ||
    Array.isArray(strategyConfig)
  ) {
    return [];
  }
  const raw = (strategyConfig as { individualAssignments?: unknown })
    .individualAssignments;
  if (!Array.isArray(raw)) {
    return [];
  }

  const seen = new Set<string>();
  const result: ExternalIndividualAssignment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const studentId =
      typeof (item as { studentId?: unknown }).studentId === "string"
        ? (item as { studentId: string }).studentId.trim()
        : "";
    if (!studentId || seen.has(studentId)) continue;
    seen.add(studentId);
    const facultyIdRaw = (item as { facultyId?: unknown }).facultyId;
    const facultyId =
      typeof facultyIdRaw === "string" && facultyIdRaw.trim().length > 0
        ? facultyIdRaw.trim()
        : null;
    result.push({ studentId, facultyId });
  }
  return result;
}

export function getAttendancePostedScopesFromConfig(
  strategyConfig: unknown,
): string[] {
  if (
    !strategyConfig ||
    typeof strategyConfig !== "object" ||
    Array.isArray(strategyConfig)
  ) {
    return [];
  }
  const raw = (strategyConfig as { attendancePostedScopes?: unknown })
    .attendancePostedScopes;
  if (!Array.isArray(raw)) {
    return [];
  }
  return Array.from(
    new Set(
      raw.filter(
        (v): v is string => typeof v === "string" && v.trim().length > 0,
      ),
    ),
  );
}

export interface SubmissionScoreInput {
  questionId: string;
  testCasesPassed: number | null;
  totalTestCases: number | null;
  verdict: string | null;
}

export interface PartScoreBreakdown {
  partId: string;
  title: string;
  score: number;
  totalMarks: number;
  attemptedCount: number;
  questionCount: number;
}

export function computeQuestionScoreRatios(
  questionIds: string[],
  submissionRows: SubmissionScoreInput[],
): {
  passedQuestionIds: Set<string>;
  questionScores: Record<string, number>;
} {
  const passedQuestionIds = new Set<string>();
  const questionScores: Record<string, number> = {};

  for (const qId of questionIds) {
    const qSubmissions = submissionRows.filter((s) => s.questionId === qId);
    const hasPassed = qSubmissions.some((s) => s.verdict === "passed");
    if (hasPassed) {
      passedQuestionIds.add(qId);
      questionScores[qId] = 1;
    } else {
      let maxRatio = 0;
      for (const s of qSubmissions) {
        if (s.totalTestCases && s.totalTestCases > 0) {
          const ratio = (s.testCasesPassed || 0) / s.totalTestCases;
          if (ratio > maxRatio) {
            maxRatio = ratio;
          }
        }
      }
      questionScores[qId] = maxRatio;
    }
  }

  return { passedQuestionIds, questionScores };
}

function computeBestOfOnePartScore(
  part: AssignedExamPart,
  questionScores: Record<string, number>,
  passedQuestionIds: Set<string>,
): number {
  if (part.questions.length === 0) return 0;
  let best = 0;
  for (const q of part.questions) {
    const effectiveMax =
      part.strategyType !== "difficulty_mix" ? part.totalMarks : q.maxMarks;
    const earned = passedQuestionIds.has(q.questionId)
      ? effectiveMax
      : effectiveMax * (questionScores[q.questionId] ?? 0);
    if (earned > best) {
      best = earned;
    }
  }
  return Math.min(part.totalMarks, roundMarks(best));
}

export function calculateMultiPartScoreBreakdown(
  assignedParts: AssignedExamPart[],
  submissionRows: SubmissionScoreInput[],
  options?: { isExternalAssessment?: boolean },
): PartScoreBreakdown[] {
  const allQuestionIds = assignedParts.flatMap((p) =>
    p.questions.map((q) => q.questionId),
  );
  const { passedQuestionIds, questionScores } = computeQuestionScoreRatios(
    allQuestionIds,
    submissionRows,
  );
  const attemptedSet = new Set(submissionRows.map((s) => s.questionId));
  const isExternal = Boolean(options?.isExternalAssessment);

  return assignedParts.map((part, idx) => {
    const attemptedCount = part.questions.filter((q) =>
      attemptedSet.has(q.questionId),
    ).length;

    let partScore = 0;
    if (isExternalBestOfOnePart(part, idx, isExternal)) {
      partScore = computeBestOfOnePartScore(
        part,
        questionScores,
        passedQuestionIds,
      );
    } else if (part.questions.length > 0) {
      const allPartQuestionsPassed = part.questions.every((q) =>
        passedQuestionIds.has(q.questionId),
      );
      if (allPartQuestionsPassed) {
        partScore = part.totalMarks;
      } else {
        for (const q of part.questions) {
          const ratio = questionScores[q.questionId] ?? 0;
          partScore += q.maxMarks * ratio;
        }
      }
    }

    return {
      partId: part.partId,
      title: part.title,
      score: Math.min(part.totalMarks, roundMarks(partScore)),
      totalMarks: part.totalMarks,
      attemptedCount,
      questionCount: part.questions.length,
    };
  });
}

export function calculateMultiPartQuestionScores(
  assignedParts: AssignedExamPart[],
  submissionRows: SubmissionScoreInput[],
  options?: { isExternalAssessment?: boolean },
): Array<{
  partId: string;
  title: string;
  questionScores: number[];
}> {
  const allQuestionIds = assignedParts.flatMap((p) =>
    p.questions.map((q) => q.questionId),
  );
  const { passedQuestionIds, questionScores } = computeQuestionScoreRatios(
    allQuestionIds,
    submissionRows,
  );
  const isExternal = Boolean(options?.isExternalAssessment);

  return assignedParts.map((part, idx) => {
    if (isExternalBestOfOnePart(part, idx, isExternal)) {
      return {
        partId: part.partId,
        title: part.title,
        questionScores: [
          computeBestOfOnePartScore(part, questionScores, passedQuestionIds),
        ],
      };
    }

    return {
      partId: part.partId,
      title: part.title,
      questionScores: part.questions.map((q) => {
        if (passedQuestionIds.has(q.questionId)) {
          return roundMarks(q.maxMarks);
        }
        const ratio = questionScores[q.questionId] ?? 0;
        return roundMarks(q.maxMarks * ratio);
      }),
    };
  });
}

export function calculateMultiPartScore(
  assignedParts: AssignedExamPart[],
  questionScores: Record<string, number>,
  passedQuestionIds: Set<string>,
  options?: { isExternalAssessment?: boolean },
): number {
  let total = 0;
  const isExternal = Boolean(options?.isExternalAssessment);

  for (let idx = 0; idx < assignedParts.length; idx++) {
    const part = assignedParts[idx];
    if (part.questions.length === 0) continue;

    if (isExternalBestOfOnePart(part, idx, isExternal)) {
      total += computeBestOfOnePartScore(
        part,
        questionScores,
        passedQuestionIds,
      );
      continue;
    }

    const allPartQuestionsPassed = part.questions.every((q) =>
      passedQuestionIds.has(q.questionId),
    );

    if (allPartQuestionsPassed) {
      total += part.totalMarks;
      continue;
    }

    let partScore = 0;
    for (const q of part.questions) {
      const ratio = questionScores[q.questionId] ?? 0;
      partScore += q.maxMarks * ratio;
    }
    total += Math.min(part.totalMarks, roundMarks(partScore));
  }

  return roundMarks(total);
}
