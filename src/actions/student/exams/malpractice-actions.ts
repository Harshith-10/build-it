"use server";

import { and, eq, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { db } from "@/db";
import { examAssignments, malpracticeEvents } from "@/db/schema";
import { auth } from "@/lib/auth";

const MAX_MALPRACTICE_LIMIT = 3;

interface MalpracticeResult {
  success: boolean;
  terminated: boolean;
  warningsLeft: number;
  error?: string;
  redirectPath?: string;
  ignored?: boolean;
}

export async function recordMalpractice(
  assignmentId: string,
  type: string,
  details?: string,
  isSevere: boolean = true,
): Promise<MalpracticeResult> {
  try {
    const requestHeaders = await headers();

    const session = await auth.api.getSession({
      headers: requestHeaders,
    });

    if (!session) {
      return {
        success: false,
        terminated: false,
        warningsLeft: 0,
        error: "Unauthorized",
      };
    }

    const txOutcome = await db.transaction(async (tx) => {
      // 1. Fetch Assignment
      const assignment = await tx.query.examAssignments.findFirst({
        where: eq(examAssignments.id, assignmentId),
      });

      if (!assignment) {
        return {
          result: {
            success: false,
            terminated: false,
            warningsLeft: 0,
            error: "Assignment not found",
          } satisfies MalpracticeResult,
        };
      }

      if (assignment.userId !== session.user.id) {
        return {
          result: {
            success: false,
            terminated: false,
            warningsLeft: 0,
            error: "Unauthorized access to assignment",
          } satisfies MalpracticeResult,
        };
      }

      if (assignment.status === "completed" || assignment.isTerminated) {
        return {
          result: {
            success: true,
            terminated: true,
            warningsLeft: 0,
          } satisfies MalpracticeResult,
        };
      }

      // 2. Non-severe event: log and return without incrementing strike count
      if (!isSevere) {
        await tx.insert(malpracticeEvents).values({
          assignmentId,
          type,
          details,
        });

        return {
          result: {
            success: true,
            terminated: false,
            warningsLeft: Math.max(
              0,
              MAX_MALPRACTICE_LIMIT - assignment.malpracticeCount,
            ),
          } satisfies MalpracticeResult,
        };
      }

      // 3. Atomically increment strike count under row lock (prevents lost updates)
      const [updated] = await tx
        .update(examAssignments)
        .set({
          malpracticeCount: sql`${examAssignments.malpracticeCount} + 1`,
        })
        .where(
          and(
            eq(examAssignments.id, assignmentId),
            ne(examAssignments.status, "completed"),
            eq(examAssignments.isTerminated, false),
          ),
        )
        .returning({
          malpracticeCount: examAssignments.malpracticeCount,
          examId: examAssignments.examId,
        });

      if (!updated) {
        return {
          result: {
            success: true,
            terminated: true,
            warningsLeft: 0,
          } satisfies MalpracticeResult,
        };
      }

      await tx.insert(malpracticeEvents).values({
        assignmentId,
        type,
        details,
      });

      // 4. Check Limit & Terminate within same transaction
      if (updated.malpracticeCount >= MAX_MALPRACTICE_LIMIT) {
        await tx
          .update(examAssignments)
          .set({
            status: "completed",
            score: 0, // Absolute 0 as requested
            isTerminated: true,
            completedAt: new Date(),
          })
          .where(eq(examAssignments.id, assignmentId));

        return {
          examId: updated.examId,
          result: {
            success: true,
            terminated: true,
            warningsLeft: 0,
            redirectPath: `/exams/${updated.examId}/results`,
          } satisfies MalpracticeResult,
        };
      }

      return {
        examId: updated.examId,
        result: {
          success: true,
          terminated: false,
          warningsLeft: MAX_MALPRACTICE_LIMIT - updated.malpracticeCount,
        } satisfies MalpracticeResult,
      };
    });

    if (txOutcome.examId) {
      revalidatePath(`/exams/${txOutcome.examId}`);
    }

    return txOutcome.result;
  } catch (error) {
    console.error("Malpractice recording error:", error);
    return {
      success: false,
      terminated: false,
      warningsLeft: 0,
      error: "Failed to record event",
    };
  }
}
