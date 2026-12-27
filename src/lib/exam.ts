import {
  computePartQuestionCount,
  getMultiPartStrategyParts,
} from "./coding-parts";

export interface ExamQuestionCountSource {
  strategyType: string;
  strategyConfig: unknown;
}

export const EXAM_SUBMISSION_GRACE_MS = 5 * 60 * 1000;

export type ExamTimingPhase = "before_deadline" | "grace_window" | "expired";

export interface ExamTimingSnapshot {
  serverNowMs: number;
  startedAtMs: number;
  deadlineMs: number;
  graceDeadlineMs: number;
  remainingMs: number;
  graceRemainingMs: number;
  phase: ExamTimingPhase;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  return value as Record<string, unknown>;
}

function asDate(value: Date | string | number): Date {
  return value instanceof Date ? value : new Date(value);
}

export function buildExamTimingSnapshot({
  startedAt,
  durationMinutes,
  now = new Date(),
  graceMs = EXAM_SUBMISSION_GRACE_MS,
}: {
  startedAt: Date | string | number | null | undefined;
  durationMinutes: number;
  now?: Date;
  graceMs?: number;
}): ExamTimingSnapshot | null {
  if (!startedAt) return null;

  const startedAtMs = asDate(startedAt).getTime();
  const safeDurationMinutes = Math.max(0, durationMinutes);
  const deadlineMs = startedAtMs + safeDurationMinutes * 60 * 1000;
  const graceDeadlineMs = deadlineMs + Math.max(0, graceMs);
  const serverNowMs = now.getTime();
  const remainingMs = deadlineMs - serverNowMs;
  const graceRemainingMs = graceDeadlineMs - serverNowMs;

  const phase: ExamTimingPhase =
    remainingMs > 0
      ? "before_deadline"
      : graceRemainingMs >= 0
        ? "grace_window"
        : "expired";

  return {
    serverNowMs,
    startedAtMs,
    deadlineMs,
    graceDeadlineMs,
    remainingMs,
    graceRemainingMs,
    phase,
  };
}

/**
 * Returns the effective completion timestamp if an `in_progress` exam assignment
 * has passed its allowed submission deadline (including grace period), or `null`
 * if the student may still be actively attempting the exam.
 *
 * When `startedAt` is present, this strictly matches `buildExamTimingSnapshot`
 * so an active student inside the session view is never prematurely finalized.
 * When `startedAt` is missing, falls back to `fallbackEndTime + graceMs`.
 */
export function getExpiredAssignmentCompletedAt({
  startedAt,
  durationMinutes,
  fallbackEndTime,
  now = new Date(),
  graceMs = EXAM_SUBMISSION_GRACE_MS,
}: {
  startedAt: Date | string | number | null | undefined;
  durationMinutes: number;
  fallbackEndTime?: Date | string | number | null;
  now?: Date;
  graceMs?: number;
}): Date | null {
  const nowMs = now.getTime();

  if (startedAt) {
    const timing = buildExamTimingSnapshot({
      startedAt,
      durationMinutes,
      now,
      graceMs,
    });
    if (timing?.phase === "expired") {
      return new Date(Math.min(timing.graceDeadlineMs, nowMs));
    }
    return null;
  }

  if (fallbackEndTime) {
    const slotGraceDeadlineMs =
      asDate(fallbackEndTime).getTime() + Math.max(0, graceMs);
    if (nowMs > slotGraceDeadlineMs) {
      return new Date(Math.min(slotGraceDeadlineMs, nowMs));
    }
  }

  return null;
}

/**
 * Computes the latest effective end time across a set of exam group slots,
 * falling back to the exam's global `endTime`.
 */
export function getLatestEffectiveEndTime(
  examEndTime: Date | null | undefined,
  slotEndTimes: Array<Date | null | undefined>,
): Date | null {
  if (!examEndTime && slotEndTimes.every((t) => !t)) {
    return null;
  }

  let latestMs: number | null = null;
  for (const slotEnd of slotEndTimes) {
    const effective = slotEnd ?? examEndTime;
    if (!effective) continue;
    const ms = effective.getTime();
    if (latestMs === null || ms > latestMs) {
      latestMs = ms;
    }
  }

  if (latestMs === null && examEndTime) {
    return examEndTime;
  }

  return latestMs !== null ? new Date(latestMs) : null;
}

export const AUTO_SUBMIT_MAX_ATTEMPTS = 5;
export const AUTO_SUBMIT_BASE_RETRY_MS = 3000;
export const AUTO_SUBMIT_MAX_RETRY_MS = 30000;
export const AUTO_SUBMIT_MIN_EARLY_RETRY_MS = 1000;

/**
 * Returns the exponential backoff delay before the next client auto-submit retry,
 * or `null` when retry attempts are exhausted.
 */
export function getAutoSubmitRetryDelayMs(
  attemptNumber: number,
  {
    maxAttempts = AUTO_SUBMIT_MAX_ATTEMPTS,
    baseDelayMs = AUTO_SUBMIT_BASE_RETRY_MS,
    maxDelayMs = AUTO_SUBMIT_MAX_RETRY_MS,
  }: {
    maxAttempts?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
  } = {},
): number | null {
  if (attemptNumber >= maxAttempts) {
    return null;
  }
  const exponent = Math.max(0, attemptNumber - 1);
  return Math.min(maxDelayMs, baseDelayMs * 2 ** exponent);
}

/**
 * Decides how client auto-submit should behave after a failed `finish` attempt.
 */
export function resolveAutoSubmitRetry({
  attemptNumber,
  isEarlyRejection,
  remainingMs,
  maxAttempts = AUTO_SUBMIT_MAX_ATTEMPTS,
  baseDelayMs = AUTO_SUBMIT_BASE_RETRY_MS,
  maxDelayMs = AUTO_SUBMIT_MAX_RETRY_MS,
}: {
  attemptNumber: number;
  isEarlyRejection: boolean;
  remainingMs?: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}): {
  shouldRetry: boolean;
  nextAttemptCount: number;
  delayMs: number | null;
} {
  if (isEarlyRejection) {
    const safeDelayMs = Math.max(
      AUTO_SUBMIT_MIN_EARLY_RETRY_MS,
      Math.min(maxDelayMs, remainingMs ?? AUTO_SUBMIT_MIN_EARLY_RETRY_MS),
    );
    return {
      shouldRetry: true,
      nextAttemptCount: 0,
      delayMs: safeDelayMs,
    };
  }

  const delayMs = getAutoSubmitRetryDelayMs(attemptNumber, {
    maxAttempts,
    baseDelayMs,
    maxDelayMs,
  });

  if (delayMs === null) {
    return {
      shouldRetry: false,
      nextAttemptCount: attemptNumber,
      delayMs: null,
    };
  }

  return {
    shouldRetry: true,
    nextAttemptCount: attemptNumber,
    delayMs,
  };
}

export function getExamQuestionCount(exam: ExamQuestionCountSource): number {
  const config = asRecord(exam.strategyConfig);

  if (!config) {
    return 0;
  }

  if (exam.strategyType === "random_n") {
    return typeof config.count === "number" ? config.count : 0;
  }

  if (exam.strategyType === "difficulty_mix") {
    return ([config.easy, config.medium, config.hard] as const).reduce<number>(
      (sum, value) => sum + (typeof value === "number" ? value : 0),
      0,
    );
  }

  if (exam.strategyType === "fixed_set") {
    return Array.isArray(config.questionIds) ? config.questionIds.length : 0;
  }

  if (exam.strategyType === "multi_part") {
    const parts = getMultiPartStrategyParts(
      exam.strategyType,
      exam.strategyConfig,
    );
    if (!parts) return 0;
    return parts.reduce((sum, part) => sum + computePartQuestionCount(part), 0);
  }

  return 0;
}
