"use server";

import { gte, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db";
import { platformVisits } from "@/db/schema/analytics";
import {
  buildAnalyticsWindows,
  buildDailyTrends,
  buildHourlyTrends,
  buildPeakHours,
  computeVisitsChangePct,
  type DashboardAnalyticsResponse,
} from "@/lib/analytics-time";
import { auth } from "@/lib/auth";
import { requireAdmin } from "@/lib/auth-access";

/**
 * Record a user visit / page view event
 */
export async function recordVisit({
  path,
  userAgent,
}: {
  path: string;
  userAgent?: string;
}) {
  try {
    const reqHeaders = await headers();
    const session = await auth.api.getSession({
      headers: reqHeaders,
    });

    const ipAddress =
      reqHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      reqHeaders.get("x-real-ip") ||
      null;

    await db.insert(platformVisits).values({
      userId: session?.user?.id ?? null,
      path: path.slice(0, 500),
      userAgent:
        (userAgent || reqHeaders.get("user-agent") || "").slice(0, 500) || null,
      ipAddress,
    });

    return { success: true };
  } catch (error) {
    console.error("Error logging platform visit:", error);
    return { success: false };
  }
}

/**
 * Aggregate platform visit telemetry for the admin dashboard in a single parallel batch.
 */
export async function getDashboardAnalytics(): Promise<DashboardAnalyticsResponse> {
  await requireAdmin();

  const windows = buildAnalyticsWindows(new Date());

  const [
    windowOverviewRes,
    totalVisitsRes,
    hourlyRows,
    daily30dRows,
    peakHourRows,
  ] = await Promise.all([
    db
      .select({
        visitsToday: sql<number>`count(*) FILTER (WHERE ${platformVisits.createdAt} >= ${windows.startOfToday})::int`,
        visitsYesterday: sql<number>`count(*) FILTER (WHERE ${platformVisits.createdAt} >= ${windows.startOfYesterday} AND ${platformVisits.createdAt} < ${windows.startOfToday})::int`,
        uniqueUsersToday: sql<number>`count(DISTINCT ${platformVisits.userId}) FILTER (WHERE ${platformVisits.createdAt} >= ${windows.startOfToday} AND ${platformVisits.userId} IS NOT NULL)::int`,
        visitsThisWeek: sql<number>`count(*) FILTER (WHERE ${platformVisits.createdAt} >= ${windows.sevenDaysStart})::int`,
        visitsThisMonth: sql<number>`count(*)::int`,
        onlineUsersNow: sql<number>`count(DISTINCT ${platformVisits.userId}) FILTER (WHERE ${platformVisits.createdAt} >= ${windows.fifteenMinsAgo} AND ${platformVisits.userId} IS NOT NULL)::int`,
      })
      .from(platformVisits)
      .where(gte(platformVisits.createdAt, windows.thirtyDaysStart)),
    db.select({ count: sql<number>`count(*)::int` }).from(platformVisits),
    db
      .select({
        hour: sql<number>`extract(hour from ${platformVisits.createdAt})::int`,
        visits: sql<number>`count(*)::int`,
        uniqueUsers: sql<number>`count(distinct ${platformVisits.userId})::int`,
      })
      .from(platformVisits)
      .where(gte(platformVisits.createdAt, windows.startOfToday))
      .groupBy(sql`extract(hour from ${platformVisits.createdAt})`),
    db
      .select({
        dateStr: sql<string>`to_char(${platformVisits.createdAt}, 'YYYY-MM-DD')`,
        visits: sql<number>`count(*)::int`,
        uniqueUsers: sql<number>`count(distinct ${platformVisits.userId})::int`,
      })
      .from(platformVisits)
      .where(gte(platformVisits.createdAt, windows.thirtyDaysStart))
      .groupBy(sql`to_char(${platformVisits.createdAt}, 'YYYY-MM-DD')`),
    db
      .select({
        hour: sql<number>`extract(hour from ${platformVisits.createdAt})::int`,
        visits: sql<number>`count(*)::int`,
      })
      .from(platformVisits)
      .where(gte(platformVisits.createdAt, windows.thirtyDaysStart))
      .groupBy(sql`extract(hour from ${platformVisits.createdAt})`),
  ]);

  const overviewRow = windowOverviewRes[0];
  const visitsToday = overviewRow?.visitsToday ?? 0;
  const visitsYesterday = overviewRow?.visitsYesterday ?? 0;
  const uniqueUsersToday = overviewRow?.uniqueUsersToday ?? 0;
  const visitsThisWeek = overviewRow?.visitsThisWeek ?? 0;
  const visitsThisMonth = overviewRow?.visitsThisMonth ?? 0;
  const onlineUsersNow = overviewRow?.onlineUsersNow ?? 0;
  const totalVisitsAllTime = totalVisitsRes[0]?.count ?? 0;

  return {
    overview: {
      visitsToday,
      visitsYesterday,
      visitsTodayChangePct: computeVisitsChangePct(
        visitsToday,
        visitsYesterday,
      ),
      uniqueUsersToday,
      visitsThisWeek,
      visitsThisMonth,
      onlineUsersNow,
      totalVisitsAllTime,
    },
    trends: {
      today: buildHourlyTrends(hourlyRows, windows),
      sevenDays: buildDailyTrends(daily30dRows, windows, 7, true),
      thirtyDays: buildDailyTrends(daily30dRows, windows, 30, false),
    },
    peakHours: buildPeakHours(peakHourRows),
  };
}
