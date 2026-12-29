"use server";

import { and, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { db } from "@/db";
import { type GradingConfigMap, examAttendance } from "@/db/schema";
import { examAssignments, submissions } from "@/db/schema/assignments";
import { questions, testCases } from "@/db/schema/questions";
import { auth } from "@/lib/auth";
import { buildExamTimingSnapshot } from "@/lib/exam";
import { checkExternalAssessmentAttendanceAccess } from "@/lib/external-attendance";
import {
  calculateMultiPartScore,
  computeQuestionScoreRatios,
} from "@/lib/coding-parts";
import { calculateGradingScore } from "@/lib/grading";
import {
  executeCode,
  JetError,
  type JetTestCase,
  type JobResult,
  mapTestCases,
} from "@/lib/jet";

// ============================================
// Types
// ============================================

export interface SubmitQuestionInput {
  assignmentId: string;
  questionId: string;
  code: string;
  language: string;
  version?: string;
}

export interface SubmitResult {
  success: boolean;
  verdict?: "passed" | "failed" | "compile_error" | "runtime_error";
  score?: number;
  testCasesPassed?: number;
  totalTestCases?: number;
  error?: string;
  details?: string; // Logic for more info (e.g. compilation error message)
}

// ============================================
// Server Action
// ============================================

export async function submitQuestion(
  input: SubmitQuestionInput,
): Promise<SubmitResult> {
  // 1. Auth Check
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    return { success: false, error: "Unauthorized: Please sign in" };
  }

  try {
    // 2. Validate Assignment Ownership & Status
    const assignment = await db.query.examAssignments.findFirst({
      where: and(
        eq(examAssignments.id, input.assignmentId),
        eq(examAssignments.userId, session.user.id),
      ),
      with: {
        exam: true, // Fetch exam details for grading config
      },
    });

    if (!assignment) {
      return { success: false, error: "Assignment not found or unauthorized" };
    }

    if (assignment.status === "completed") {
      return { success: false, error: "Exam is already completed" };
    }

    if (assignment.exam.assessmentType === "external_assessment") {
      const access = await checkExternalAssessmentAttendanceAccess(
        assignment.exam,
        session.user.id,
      );
      if (!access.allowed) {
        return {
          success: false,
          error:
            access.reason === "not_posted"
              ? "Attendance has not been posted by your faculty yet."
              : "Attendance Lockout: You are not marked present for this assessment.",
        };
      }
    } else if (assignment.exam.attendancePosted) {
      const attendance = await db.query.examAttendance.findFirst({
        where: and(
          eq(examAttendance.examId, assignment.examId),
          eq(examAttendance.userId, session.user.id),
        ),
      });
      if (attendance && !attendance.present) {
        return {
          success: false,
          error: "Attendance Lockout: You have been marked absent for this exam.",
        };
      }
    }

    const timing = buildExamTimingSnapshot({
      startedAt: assignment.startedAt,
      durationMinutes: assignment.exam.durationMinutes,
    });

    if (timing && timing.phase !== "before_deadline") {
      if (timing.phase === "expired") {
        await db
          .update(examAssignments)
          .set({
            status: "completed",
            completedAt: new Date(),
          })
          .where(eq(examAssignments.id, input.assignmentId));

        revalidatePath(`/exams/${assignment.examId}`);

        return {
          success: false,
          error:
            "Exam grace period has ended. The exam is closed and no more submissions are accepted.",
        };
      }

      return {
        success: false,
        error:
          "Coding window has ended. Use End Exam to submit within the 5-minute grace period.",
      };
    }

    const assignedQuestionIds = Array.isArray(assignment.assignedQuestionIds)
      ? (assignment.assignedQuestionIds as string[])
      : [];
    const assignedPartQuestionIds =
      Array.isArray(assignment.assignedParts) &&
      assignment.assignedParts.length > 0
        ? new Set(
            assignment.assignedParts.flatMap((part) =>
              part.questions.map((q) => q.questionId),
            ),
          )
        : null;

    const isAssignedQuestion =
      assignedQuestionIds.includes(input.questionId) &&
      (!assignedPartQuestionIds ||
        assignedPartQuestionIds.has(input.questionId));

    if (!isAssignedQuestion) {
      return {
        success: false,
        error: "Question is not assigned to this assessment attempt.",
      };
    }

    // 3. Fetch Hidden Test Cases
    const hiddenTestCases = await db.query.testCases.findMany({
      where: and(
        eq(testCases.questionId, input.questionId),
        eq(testCases.isHidden, true),
      ),
    });

    // Fallback: If no hidden cases, use ALL cases
    let gradingTestCases = hiddenTestCases;
    if (gradingTestCases.length === 0) {
      gradingTestCases = await db.query.testCases.findMany({
        where: eq(testCases.questionId, input.questionId),
      });
    }

    if (gradingTestCases.length === 0) {
      return { success: false, error: "No test cases found for grading" };
    }

    // 4. Jet Execution (Hidden Test Cases)
    if (!input.version) {
      return { success: false, error: "Runtime version is required" };
    }

    const jetTestCases: JetTestCase[] = mapTestCases(
      gradingTestCases.map((tc) => ({
        id: tc.id,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
      })),
    );

    const executionResult: JobResult = await executeCode(
      session.user.id,
      input.code,
      input.language,
      input.version,
      jetTestCases,
    );

    // 5. Determine Verdict
    let verdict: "passed" | "failed" | "compile_error" | "runtime_error" =
      "failed";
    let passedCount = 0;
    let details = "";

    if (
      executionResult.compile &&
      executionResult.compile.status === "COMPILATION_ERROR"
    ) {
      verdict = "compile_error";
      details = executionResult.compile.stderr || "Compilation failed";
    } else if (
      executionResult.run &&
      executionResult.run.status !== "SUCCESS"
    ) {
      verdict = "runtime_error";
      details =
        executionResult.run.stderr ||
        `Runtime Error: ${executionResult.run.status}`;
    } else {
      // Check test cases
      const parsedResults = executionResult.testcases ?? [];
      passedCount = parsedResults.filter((tc) => tc.passed).length;

      if (passedCount === gradingTestCases.length) {
        verdict = "passed";
      } else {
        verdict = "failed";
      }
    }

    // 6. Prepare grading metadata before acquiring the row lock.
    const gradingStrategy = assignment.exam.gradingStrategy;
    const gradingConfig = assignment.exam
      .gradingConfig as GradingConfigMap[keyof GradingConfigMap];
    const hasMultiParts =
      Array.isArray(assignment.assignedParts) &&
      assignment.assignedParts.length > 0;
    const questionDifficulties: Record<string, "easy" | "medium" | "hard"> = {};

    if (!hasMultiParts && gradingStrategy === "difficulty_based") {
      const questionDetails = await db.query.questions.findMany({
        where: inArray(questions.id, assignedQuestionIds),
        columns: {
          id: true,
          difficulty: true,
        },
      });
      questionDetails.forEach((q) => {
        questionDifficulties[q.id] = q.difficulty;
      });
    }

    // 7. Atomically verify the assignment is still active, save submission, and update score.
    const savedResult = await db.transaction(async (tx) => {
      const [lockedAssignment] = await tx
        .select({
          id: examAssignments.id,
          status: examAssignments.status,
          score: examAssignments.score,
          isTerminated: examAssignments.isTerminated,
        })
        .from(examAssignments)
        .where(
          and(
            eq(examAssignments.id, input.assignmentId),
            eq(examAssignments.userId, session.user.id),
          ),
        )
        .for("update");

      if (
        !lockedAssignment ||
        lockedAssignment.status !== "in_progress" ||
        lockedAssignment.isTerminated
      ) {
        return null;
      }

      await tx.insert(submissions).values({
        assignmentId: input.assignmentId,
        questionId: input.questionId,
        language: input.language,
        code: input.code,
        verdict: verdict,
        testCasesPassed: passedCount,
        totalTestCases: gradingTestCases.length,
      });

      // Fetch all submissions for these questions to calculate best status
      const allSubmissions = await tx
        .select({
          questionId: submissions.questionId,
          testCasesPassed: submissions.testCasesPassed,
          totalTestCases: submissions.totalTestCases,
          verdict: submissions.verdict,
        })
        .from(submissions)
        .where(eq(submissions.assignmentId, input.assignmentId));

      // Determine which questions are "passed" (fully solved) and calculate partial scores
      const { passedQuestionIds, questionScores } = computeQuestionScoreRatios(
        assignedQuestionIds,
        allSubmissions,
      );

      const newScore = hasMultiParts
        ? calculateMultiPartScore(
            assignment.assignedParts!,
            questionScores,
            passedQuestionIds,
            {
              isExternalAssessment:
                assignment.exam.assessmentType === "external_assessment",
            },
          )
        : calculateGradingScore({
            strategy: gradingStrategy,
            config: gradingConfig,
            passedQuestionIds: Array.from(passedQuestionIds),
            questionDifficulties,
            questionScores,
          });

      // Score is monotonically increasing — update atomically in SQL to prevent race conditions
      const [updatedAssignment] = await tx
        .update(examAssignments)
        .set({ score: newScore })
        .where(
          and(
            eq(examAssignments.id, input.assignmentId),
            eq(examAssignments.status, "in_progress"),
            sql`COALESCE(${examAssignments.score}, 0) < ${newScore}`,
          ),
        )
        .returning({ score: examAssignments.score });

      const persistedScore =
        updatedAssignment?.score ?? Math.max(lockedAssignment.score ?? 0, 0);

      return { score: persistedScore };
    });

    if (!savedResult) {
      return {
        success: false,
        error: "Exam is already completed",
      };
    }

    revalidatePath(`/exams/${assignment.examId}`);

    return {
      success: true,
      verdict,
      score: savedResult.score,
      testCasesPassed: passedCount,
      totalTestCases: gradingTestCases.length,
      details,
    };
  } catch (error) {
    console.error("Submission error:", error);
    if (error instanceof JetError) {
      return {
        success: false,
        error: `Execution Engine Error: ${error.message}`,
      };
    }
    return { success: false, error: "Failed to process submission" };
  }
}
