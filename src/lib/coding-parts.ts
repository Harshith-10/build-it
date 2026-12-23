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

export interface MultiPartStrategyConfig {
  parts: CodingAssessmentPart[];
  collectionIds: string[];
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

export function calculateMultiPartScore(
  assignedParts: AssignedExamPart[],
  questionScores: Record<string, number>,
  passedQuestionIds: Set<string>,
): number {
  let total = 0;

  for (const part of assignedParts) {
    if (part.questions.length === 0) continue;

    const allPartQuestionsPassed = part.questions.every((q) =>
      passedQuestionIds.has(q.questionId),
    );

    if (allPartQuestionsPassed) {
      total += part.totalMarks;
      continue;
    }

    for (const q of part.questions) {
      const ratio = questionScores[q.questionId] ?? 0;
      total += q.maxMarks * ratio;
    }
  }

  return roundMarks(total);
}
