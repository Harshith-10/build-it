import assert from "node:assert/strict";
import {
  AUTO_SUBMIT_BASE_RETRY_MS,
  AUTO_SUBMIT_MAX_ATTEMPTS,
  AUTO_SUBMIT_MAX_RETRY_MS,
  AUTO_SUBMIT_MIN_EARLY_RETRY_MS,
  EXAM_SUBMISSION_GRACE_MS,
  getAutoSubmitRetryDelayMs,
  getExpiredAssignmentCompletedAt,
  getLatestEffectiveEndTime,
  resolveAutoSubmitRetry,
} from "../src/lib/exam";
import { getExpiredMcqAttemptCompletedAt } from "../src/lib/mcq";

function run() {
  const base = Date.parse("2026-12-01T10:00:00.000Z");
  const min = 60 * 1000;
  const durationMinutes = 60;
  const graceEnd = base + durationMinutes * min + EXAM_SUBMISSION_GRACE_MS;

  // 1. Coding exam expiration: before deadline & inside grace window -> null
  assert.equal(
    getExpiredAssignmentCompletedAt({
      startedAt: new Date(base),
      durationMinutes,
      fallbackEndTime: new Date(base + 30 * min),
      now: new Date(base + 30 * min),
    }),
    null,
  );
  assert.equal(
    getExpiredAssignmentCompletedAt({
      startedAt: new Date(base),
      durationMinutes,
      fallbackEndTime: new Date(base + 30 * min),
      now: new Date(base + durationMinutes * min + 1000),
    }),
    null,
  );
  // Exact boundary (graceRemainingMs === 0) is still within grace window
  assert.equal(
    getExpiredAssignmentCompletedAt({
      startedAt: new Date(base),
      durationMinutes,
      fallbackEndTime: new Date(base + 30 * min),
      now: new Date(graceEnd),
    }),
    null,
  );

  // 2. Coding exam expiration: past grace window -> deadline + grace (not `now`)
  const expiredAt = getExpiredAssignmentCompletedAt({
    startedAt: new Date(base),
    durationMinutes,
    fallbackEndTime: new Date(base + 30 * min),
    now: new Date(graceEnd + 1),
  });
  assert.equal(expiredAt?.getTime(), graceEnd);

  const farLater = getExpiredAssignmentCompletedAt({
    startedAt: new Date(base),
    durationMinutes,
    fallbackEndTime: new Date(base + 30 * min),
    now: new Date(base + 7 * 24 * 60 * min),
  });
  assert.equal(farLater?.getTime(), graceEnd);

  // 3. Coding exam expiration with missing startedAt falls back to fallbackEndTime + grace
  const fallbackEnd = base + 90 * min;
  assert.equal(
    getExpiredAssignmentCompletedAt({
      startedAt: null,
      durationMinutes,
      fallbackEndTime: new Date(fallbackEnd),
      now: new Date(fallbackEnd + EXAM_SUBMISSION_GRACE_MS),
    }),
    null,
  );
  const nullStartExpired = getExpiredAssignmentCompletedAt({
    startedAt: null,
    durationMinutes,
    fallbackEndTime: new Date(fallbackEnd),
    now: new Date(fallbackEnd + EXAM_SUBMISSION_GRACE_MS + 60 * min),
  });
  assert.equal(
    nullStartExpired?.getTime(),
    fallbackEnd + EXAM_SUBMISSION_GRACE_MS,
  );
  assert.equal(
    getExpiredAssignmentCompletedAt({
      startedAt: null,
      durationMinutes,
      fallbackEndTime: null,
      now: new Date(fallbackEnd + 60 * min),
    }),
    null,
  );

  // 4. getLatestEffectiveEndTime handles slot overrides and null fallbacks
  const globalEnd = new Date(base + 60 * min);
  const earlierSlot = new Date(base + 30 * min);
  const laterSlot = new Date(base + 120 * min);
  assert.equal(
    getLatestEffectiveEndTime(globalEnd, [])?.getTime(),
    globalEnd.getTime(),
  );
  assert.equal(
    getLatestEffectiveEndTime(globalEnd, [null, null])?.getTime(),
    globalEnd.getTime(),
  );
  assert.equal(
    getLatestEffectiveEndTime(globalEnd, [
      earlierSlot,
      null,
      laterSlot,
    ])?.getTime(),
    laterSlot.getTime(),
  );
  assert.equal(
    getLatestEffectiveEndTime(globalEnd, [earlierSlot])?.getTime(),
    earlierSlot.getTime(),
  );
  assert.equal(getLatestEffectiveEndTime(null, [null]), null);

  // 5. MCQ expiration honors full duration from login window and caps at windowEndTime + duration
  const earlyWindowEnd = new Date(base + 20 * min);
  const lateStart = new Date(base + 19 * min);
  assert.equal(
    getExpiredMcqAttemptCompletedAt({
      startedAt: lateStart,
      durationMinutes: 60,
      windowEndTime: earlyWindowEnd,
      now: new Date(earlyWindowEnd.getTime() + EXAM_SUBMISSION_GRACE_MS),
    }),
    null,
  );
  const mcqLateJoinerExpired = getExpiredMcqAttemptCompletedAt({
    startedAt: lateStart,
    durationMinutes: 60,
    windowEndTime: earlyWindowEnd,
    now: new Date(lateStart.getTime() + 60 * min + EXAM_SUBMISSION_GRACE_MS + 10_000),
  });
  assert.equal(
    mcqLateJoinerExpired?.getTime(),
    lateStart.getTime() + 60 * min + EXAM_SUBMISSION_GRACE_MS,
  );
  const mcqCappedByWindowPlusDuration = getExpiredMcqAttemptCompletedAt({
    startedAt: new Date(base + 40 * min),
    durationMinutes: 60,
    windowEndTime: earlyWindowEnd,
    now: new Date(earlyWindowEnd.getTime() + 60 * min + EXAM_SUBMISSION_GRACE_MS + 10_000),
  });
  assert.equal(
    mcqCappedByWindowPlusDuration?.getTime(),
    earlyWindowEnd.getTime() + 60 * min + EXAM_SUBMISSION_GRACE_MS,
  );
  const mcqCappedByDuration = getExpiredMcqAttemptCompletedAt({
    startedAt: new Date(base),
    durationMinutes: 30,
    windowEndTime: new Date(base + 120 * min),
    now: new Date(base + 90 * min),
  });
  assert.equal(
    mcqCappedByDuration?.getTime(),
    base + 30 * min + EXAM_SUBMISSION_GRACE_MS,
  );
  const mcqNullStart = getExpiredMcqAttemptCompletedAt({
    startedAt: null,
    durationMinutes: 60,
    windowEndTime: earlyWindowEnd,
    now: new Date(earlyWindowEnd.getTime() + 60 * min),
  });
  assert.equal(
    mcqNullStart?.getTime(),
    earlyWindowEnd.getTime() + EXAM_SUBMISSION_GRACE_MS,
  );

  // 6. Auto-submit retry: server-clock rejection resets counter & waits non-zero delay
  assert.deepEqual(
    resolveAutoSubmitRetry({ attemptNumber: 3, isEarlyRejection: true }),
    {
      shouldRetry: true,
      nextAttemptCount: 0,
      delayMs: AUTO_SUBMIT_MIN_EARLY_RETRY_MS,
    },
  );
  assert.deepEqual(
    resolveAutoSubmitRetry({
      attemptNumber: 2,
      isEarlyRejection: true,
      remainingMs: 12000,
    }),
    {
      shouldRetry: true,
      nextAttemptCount: 0,
      delayMs: 12000,
    },
  );
  assert.deepEqual(
    resolveAutoSubmitRetry({
      attemptNumber: 2,
      isEarlyRejection: true,
      remainingMs: 90000,
    }),
    {
      shouldRetry: true,
      nextAttemptCount: 0,
      delayMs: AUTO_SUBMIT_MAX_RETRY_MS,
    },
  );

  // 7. Auto-submit retry: exponential backoff and cap on network/server errors
  assert.equal(getAutoSubmitRetryDelayMs(1), AUTO_SUBMIT_BASE_RETRY_MS);
  assert.equal(getAutoSubmitRetryDelayMs(2), AUTO_SUBMIT_BASE_RETRY_MS * 2);
  assert.equal(getAutoSubmitRetryDelayMs(3), AUTO_SUBMIT_BASE_RETRY_MS * 4);
  assert.equal(getAutoSubmitRetryDelayMs(4), AUTO_SUBMIT_BASE_RETRY_MS * 8);
  assert.equal(
    getAutoSubmitRetryDelayMs(4, {
      maxAttempts: 10,
      maxDelayMs: AUTO_SUBMIT_MAX_RETRY_MS,
    }),
    24000,
  );
  assert.equal(
    getAutoSubmitRetryDelayMs(5, {
      maxAttempts: 10,
      maxDelayMs: AUTO_SUBMIT_MAX_RETRY_MS,
    }),
    AUTO_SUBMIT_MAX_RETRY_MS,
  );

  // 8. Auto-submit retry: exhaustion at AUTO_SUBMIT_MAX_ATTEMPTS
  assert.deepEqual(
    resolveAutoSubmitRetry({
      attemptNumber: AUTO_SUBMIT_MAX_ATTEMPTS,
      isEarlyRejection: false,
    }),
    {
      shouldRetry: false,
      nextAttemptCount: AUTO_SUBMIT_MAX_ATTEMPTS,
      delayMs: null,
    },
  );
  assert.deepEqual(
    resolveAutoSubmitRetry({
      attemptNumber: AUTO_SUBMIT_MAX_ATTEMPTS + 2,
      isEarlyRejection: false,
    }),
    {
      shouldRetry: false,
      nextAttemptCount: AUTO_SUBMIT_MAX_ATTEMPTS + 2,
      delayMs: null,
    },
  );

  console.log("All exam & MCQ finalization tests passed.");
}

run();
