"use server";

import { and, eq, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { user } from "@/db/schema/auth";
import { exams } from "@/db/schema/exams";
import { userGroups } from "@/db/schema/groups";
import { labs } from "@/db/schema/labs";
import { questionCollections } from "@/db/schema/question-collections";
import { questions } from "@/db/schema/questions";
import { tickets } from "@/db/schema/tickets";
import { getUserDepartment, requireAdmin } from "@/lib/auth-access";

export interface AdminDashboardStats {
  users: number;
  exams: number;
  labs: number;
  problems: number;
  groups: number;
  collections: number;
  openRequests: number;
}

/**
 * Fetch total resource counts for the admin dashboard using lightweight COUNT(*) queries.
 */
export async function getAdminDashboardStats(): Promise<AdminDashboardStats> {
  const session = await requireAdmin();
  const userDepartmentId = await getUserDepartment(session.user.id);

  const examDepartmentClause = userDepartmentId
    ? eq(exams.departmentId, userDepartmentId)
    : isNull(exams.departmentId);
  const problemDepartmentClause = userDepartmentId
    ? eq(questions.departmentId, userDepartmentId)
    : isNull(questions.departmentId);
  const groupDepartmentClause = userDepartmentId
    ? or(
        eq(userGroups.departmentId, userDepartmentId),
        isNull(userGroups.departmentId),
      )
    : isNull(userGroups.departmentId);
  const collectionDepartmentClause = userDepartmentId
    ? eq(questionCollections.departmentId, userDepartmentId)
    : isNull(questionCollections.departmentId);

  const [
    usersCount,
    examsCount,
    labsCount,
    problemsCount,
    groupsCount,
    collectionsCount,
    openRequestsCount,
  ] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(user),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(exams)
      .where(and(examDepartmentClause, eq(exams.assessmentType, "exam"))),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(labs)
      .where(sql`coalesce(${labs.branch}, '') NOT IN ('CODING', 'EXTERNAL')`),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(questions)
      .where(problemDepartmentClause),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(userGroups)
      .where(groupDepartmentClause),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(questionCollections)
      .where(collectionDepartmentClause),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(tickets)
      .where(eq(tickets.status, "open")),
  ]);

  return {
    users: usersCount[0]?.count ?? 0,
    exams: examsCount[0]?.count ?? 0,
    labs: labsCount[0]?.count ?? 0,
    problems: problemsCount[0]?.count ?? 0,
    groups: groupsCount[0]?.count ?? 0,
    collections: collectionsCount[0]?.count ?? 0,
    openRequests: openRequestsCount[0]?.count ?? 0,
  };
}
