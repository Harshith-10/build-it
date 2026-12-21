"use server";

import { sql } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db";
import { platformVisits } from "@/db/schema/analytics";
import {
  ANALYTICS_TIME_ZONE,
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
 * Aggregate platform visit telemetry in ANALYTICS_TIME_ZONE (IST) regardless of
 * the Node.js or PostgreSQL session timezone.
 */
export async function getDashboardAnalytics(): Promise<DashboardAnalyticsResponse> {
  await requireAdmin();

  const windows = buildAnalyticsWindows(new Date(), ANALYTICS_TIME_ZONE);
  const startOfTodayIso = windows.startOfToday.toISOString();
  const startOfYesterdayIso = windows.startOfYesterday.toISOString();
  const sevenDaysStartIso = windows.sevenDaysStart.toISOString();
  const thirtyDaysStartIso = windows.thirtyDaysStart.toISOString();
  const fifteenMinsAgoIso = windows.fifteenMinsAgo.toISOString();

  // `created_at` is `timestamp` (without time zone) written via Postgres `defaultNow()`.
  // Interpret it in the DB session timezone first to get a true `timestamptz` instant,
  // then project into ANALYTICS_TIME_ZONE for hour/date bucketing.
  const visitInstant = sql`(${platformVisits.createdAt} AT TIME ZONE current_setting('TIMEZONE'))`;
  const tzLiteral = sql.raw(`'${ANALYTICS_TIME_ZONE}'`);
  const visitZoned = sql`(${visitInstant} AT TIME ZONE ${tzLiteral})`;

  const [
    windowOverviewRes,
    totalVisitsRes,
    hourlyRows,
    daily30dRows,
    peakHourRows,
  ] = await Promise.all([
    db
      .select({
        visitsToday: sql<number>`count(*) FILTER (WHERE ${visitInstant} >= ${startOfTodayIso}::timestamptz)::int`,
        visitsYesterday: sql<number>`count(*) FILTER (WHERE ${visitInstant} >= ${startOfYesterdayIso}::timestamptz AND ${visitInstant} < ${startOfTodayIso}::timestamptz)::int`,
        uniqueUsersToday: sql<number>`count(DISTINCT ${platformVisits.userId}) FILTER (WHERE ${visitInstant} >= ${startOfTodayIso}::timestamptz AND ${platformVisits.userId} IS NOT NULL)::int`,
        visitsThisWeek: sql<number>`count(*) FILTER (WHERE ${visitInstant} >= ${sevenDaysStartIso}::timestamptz)::int`,
        visitsThisMonth: sql<number>`count(*)::int`,
        onlineUsersNow: sql<number>`count(DISTINCT ${platformVisits.userId}) FILTER (WHERE ${visitInstant} >= ${fifteenMinsAgoIso}::timestamptz AND ${platformVisits.userId} IS NOT NULL)::int`,
      })
      .from(platformVisits)
      .where(sql`${visitInstant} >= ${thirtyDaysStartIso}::timestamptz`),
    db.select({ count: sql<number>`count(*)::int` }).from(platformVisits),
    db
      .select({
        hour: sql<number>`extract(hour from ${visitZoned})::int`,
        visits: sql<number>`count(*)::int`,
        uniqueUsers: sql<number>`count(distinct ${platformVisits.userId})::int`,
      })
      .from(platformVisits)
      .where(sql`${visitInstant} >= ${startOfTodayIso}::timestamptz`)
      .groupBy(sql`1`),
    db
      .select({
        dateStr: sql<string>`to_char(${visitZoned}, 'YYYY-MM-DD')`,
        visits: sql<number>`count(*)::int`,
        uniqueUsers: sql<number>`count(distinct ${platformVisits.userId})::int`,
      })
      .from(platformVisits)
      .where(sql`${visitInstant} >= ${thirtyDaysStartIso}::timestamptz`)
      .groupBy(sql`1`),
    db
      .select({
        hour: sql<number>`extract(hour from ${visitZoned})::int`,
        visits: sql<number>`count(*)::int`,
      })
      .from(platformVisits)
      .where(sql`${visitInstant} >= ${thirtyDaysStartIso}::timestamptz`)
      .groupBy(sql`1`),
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
