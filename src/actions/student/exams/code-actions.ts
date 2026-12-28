"use server";

import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db";
import { examAssignments, examAttendance } from "@/db/schema";
import { auth } from "@/lib/auth";
import { buildExamTimingSnapshot } from "@/lib/exam";
import { checkExternalAssessmentAttendanceAccess } from "@/lib/external-attendance";
import {
  checkHealth,
  executeCode,
  getRuntimes as getJetRuntimes,
  JetError,
  type JetTestCase,
  type JobResult,
  mapTestCases,
} from "@/lib/jet";
import { sortRuntimes } from "@/lib/runtime-utils";
import type { TestcaseResult } from "@/types/problem";

// ============================================
// Types
// ============================================

export interface RunCodeInput {
  assignmentId?: string;
  code: string;
  language: string;
  version?: string;
  testCases: Array<{ id: string; input: string; expectedOutput: string }>;
}

export interface RunCodeResult {
  success: boolean;
  results?: TestcaseResult[];
  error?: string;
  compilationError?: string;
  executionTime?: number;
}

export interface RunCustomInput {
  assignmentId?: string;
  code: string;
  language: string;
  version?: string;
  stdin: string;
}

export interface RunCustomResult {
  success: boolean;
  stdout?: string;
  stderr?: string;
  error?: string;
  compilationError?: string;
  executionTime?: number;
}

// ============================================
// Server Actions
// ============================================

async function validateCodingWindow(
  assignmentId: string,
  userId: string,
): Promise<string | null> {
  const assignment = await db.query.examAssignments.findFirst({
    where: and(
      eq(examAssignments.id, assignmentId),
      eq(examAssignments.userId, userId),
    ),
    with: {
      exam: {
        columns: {
          id: true,
          assessmentType: true,
          durationMinutes: true,
          attendancePosted: true,
          strategyConfig: true,
        },
      },
    },
  });

  if (!assignment) {
    return "Assignment not found or unauthorized";
  }

  if (assignment.status === "completed") {
    return "Exam is already completed";
  }

  if (assignment.exam.assessmentType === "external_assessment") {
    const access = await checkExternalAssessmentAttendanceAccess(
      assignment.exam,
      userId,
    );
    if (!access.allowed) {
      return access.reason === "not_posted"
        ? "Attendance has not been posted by your faculty yet."
        : "Attendance Lockout: You are not marked present for this assessment.";
    }
  } else if (assignment.exam.attendancePosted) {
    const attendance = await db.query.examAttendance.findFirst({
      where: and(
        eq(examAttendance.examId, assignment.exam.id),
        eq(examAttendance.userId, userId),
      ),
    });
    if (attendance && !attendance.present) {
      return "Attendance Lockout: You have been marked absent for this exam.";
    }
  }

  const timing = buildExamTimingSnapshot({
    startedAt: assignment.startedAt,
    durationMinutes: assignment.exam.durationMinutes,
  });

  if (!timing || timing.phase === "before_deadline") {
    return null;
  }

  if (timing.phase === "grace_window") {
    return "Coding window has ended. Use End Exam to submit within the grace period.";
  }

  return "Exam grace period has ended. The exam is closed.";
}

/**
 * Run code against provided test cases.
 * Used for the "Run" button to test against visible test cases.
 */
export async function runCode(input: RunCodeInput): Promise<RunCodeResult> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    return { success: false, error: "Unauthorized: Please sign in" };
  }

  if (!input.version) {
    return { success: false, error: "Runtime version is required" };
  }

  if (input.assignmentId) {
    const timingError = await validateCodingWindow(
      input.assignmentId,
      session.user.id,
    );
    if (timingError) {
      return { success: false, error: timingError };
    }
  }

  try {
    const jetTestCases: JetTestCase[] = mapTestCases(input.testCases);

    const result: JobResult = await executeCode(
      session.user.id,
      input.code,
      input.language,
      input.version,
      jetTestCases,
    );

    // Check for compilation errors
    if (result.compile && result.compile.status === "COMPILATION_ERROR") {
      return {
        success: false,
        compilationError: result.compile.stderr || "Compilation failed",
      };
    }

    // Map Jet results to our TestcaseResult format
    const testResults: TestcaseResult[] = (result.testcases ?? []).map(
      (tc, index) => ({
        id: tc.id,
        passed: tc.passed,
        input: input.testCases[index]?.input || "",
        expectedOutput: input.testCases[index]?.expectedOutput || "",
        actualOutput: tc.actual_output,
        run_details: {
          stdout: tc.run_details?.stdout || "",
          stderr: tc.run_details?.stderr || "",
        },
      }),
    );

    return {
      success: true,
      results: testResults,
      executionTime: result.run?.execution_time ?? undefined,
    };
  } catch (error) {
    console.error("Code execution error:", error);

    if (error instanceof JetError) {
      return {
        success: false,
        error: `Execution service error: ${error.message}`,
      };
    }

    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to execute code",
    };
  }
}

/**
 * Run code with custom stdin input.
 * Used for the "Custom Input" tab to test with user-provided input.
 */
export async function runWithCustomInput(
  input: RunCustomInput,
): Promise<RunCustomResult> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    return { success: false, error: "Unauthorized: Please sign in" };
  }

  if (!input.version) {
    return { success: false, error: "Runtime version is required" };
  }

  if (input.assignmentId) {
    const timingError = await validateCodingWindow(
      input.assignmentId,
      session.user.id,
    );
    if (timingError) {
      return { success: false, error: timingError };
    }
  }

  try {
    const result: JobResult = await executeCode(
      session.user.id,
      input.code,
      input.language,
      input.version,
      undefined,
      input.stdin,
    );

    // Check for compilation errors
    if (result.compile && result.compile.status === "COMPILATION_ERROR") {
      return {
        success: false,
        compilationError: result.compile.stderr || "Compilation failed",
      };
    }

    // Check for runtime errors
    if (result.run && result.run.status !== "SUCCESS") {
      return {
        success: true,
        stdout: result.run.stdout,
        stderr: result.run.stderr,
        executionTime: result.run.execution_time ?? undefined,
      };
    }

    return {
      success: true,
      stdout: result.run?.stdout || "",
      stderr: result.run?.stderr || "",
      executionTime: result.run?.execution_time ?? undefined,
    };
  } catch (error) {
    console.error("Custom input execution error:", error);

    if (error instanceof JetError) {
      return {
        success: false,
        error: `Execution service error: ${error.message}`,
      };
    }

    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to execute code",
    };
  }
}

/**
 * Fetch available language runtimes from the Jet Engine.
 */
export async function getRuntimes(): Promise<{
  success: boolean;
  runtimes?: Array<{ language: string; version: string }>;
  error?: string;
}> {
  try {
    const runtimes = await getJetRuntimes();
    return { success: true, runtimes: sortRuntimes(runtimes) };
  } catch (error) {
    console.error("Failed to fetch runtimes:", error);

    if (error instanceof JetError) {
      return {
        success: false,
        error: `Failed to connect to execution service: ${error.message}`,
      };
    }

    return {
      success: false,
      error:
        error instanceof Error ? error.message : "Failed to fetch runtimes",
    };
  }
}

/**
 * Check if the Jet server is online via health endpoint.
 */
export async function checkJetHealth(): Promise<{ success: boolean }> {
  const isHealthy = await checkHealth();
  return { success: isHealthy };
}
