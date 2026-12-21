"use server";

import { gte, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db";
import { platformVisits } from "@/db/schema/analytics";
import { auth } from "@/lib/auth";
import { requireAdmin } from "@/lib/auth-access";

export type Timeframe = "today" | "7d" | "30d";

export interface GroupActivityStat {
  groupId: string;
  groupName: string;
  totalMembers: number;
  activeMembers: number;
  participationRate: number;
  totalVisits: number;
  lastActive: string | null;
}

export interface StudentActivityStat {
  id: string;
  name: string;
  username: string | null;
  email: string;
  branch: string | null;
  section: string | null;
  groupNames: string[];
  visitCount: number;
  lastActive: string | null;
}

export interface BranchSectionStat {
  name: string;
  activeStudents: number;
  visitCount: number;
}

export interface TrendDataPoint {
  label: string;
  visits: number;
  uniqueUsers: number;
  timestamp: string;
}

export interface HourlyHeatmapPoint {
  hour: number;
  label: string;
  visits: number;
  intensity: number; // 0 to 100
}

export interface DashboardAnalyticsResponse {
  overview: {
    visitsToday: number;
    visitsYesterday: number;
    visitsTodayChangePct: number;
    uniqueUsersToday: number;
    visitsThisWeek: number;
    visitsThisMonth: number;
    onlineUsersNow: number;
    totalVisitsAllTime: number;
    topGroupName: string | null;
  };
  trends: {
    today: TrendDataPoint[];
    sevenDays: TrendDataPoint[];
    thirtyDays: TrendDataPoint[];
  };
  groups: {
    today: GroupActivityStat[];
    sevenDays: GroupActivityStat[];
    thirtyDays: GroupActivityStat[];
  };
  branches: BranchSectionStat[];
  sections: BranchSectionStat[];
  peakHours: HourlyHeatmapPoint[];
  topStudents: StudentActivityStat[];
}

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

  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0,
  );
  const startOfYesterday = new Date(
    startOfToday.getTime() - 24 * 60 * 60 * 1000,
  );
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const fifteenMinsAgo = new Date(now.getTime() - 15 * 60 * 1000);

  const [
    windowOverviewRes,
    totalVisitsRes,
    hourlyRows,
    daily30dRows,
    peakHourRows,
  ] = await Promise.all([
    db
      .select({
        visitsToday: sql<number>`count(*) FILTER (WHERE ${platformVisits.createdAt} >= ${startOfToday})::int`,
        visitsYesterday: sql<number>`count(*) FILTER (WHERE ${platformVisits.createdAt} >= ${startOfYesterday} AND ${platformVisits.createdAt} < ${startOfToday})::int`,
        uniqueUsersToday: sql<number>`count(DISTINCT ${platformVisits.userId}) FILTER (WHERE ${platformVisits.createdAt} >= ${startOfToday} AND ${platformVisits.userId} IS NOT NULL)::int`,
        visitsThisWeek: sql<number>`count(*) FILTER (WHERE ${platformVisits.createdAt} >= ${sevenDaysAgo})::int`,
        visitsThisMonth: sql<number>`count(*)::int`,
        onlineUsersNow: sql<number>`count(DISTINCT ${platformVisits.userId}) FILTER (WHERE ${platformVisits.createdAt} >= ${fifteenMinsAgo} AND ${platformVisits.userId} IS NOT NULL)::int`,
      })
      .from(platformVisits)
      .where(gte(platformVisits.createdAt, thirtyDaysAgo)),
    db.select({ count: sql<number>`count(*)::int` }).from(platformVisits),
    db
      .select({
        hour: sql<number>`extract(hour from ${platformVisits.createdAt})::int`,
        visits: sql<number>`count(*)::int`,
        uniqueUsers: sql<number>`count(distinct ${platformVisits.userId})::int`,
      })
      .from(platformVisits)
      .where(gte(platformVisits.createdAt, startOfToday))
      .groupBy(sql`extract(hour from ${platformVisits.createdAt})`),
    db
      .select({
        dateStr: sql<string>`to_char(${platformVisits.createdAt}, 'YYYY-MM-DD')`,
        visits: sql<number>`count(*)::int`,
        uniqueUsers: sql<number>`count(distinct ${platformVisits.userId})::int`,
      })
      .from(platformVisits)
      .where(gte(platformVisits.createdAt, thirtyDaysAgo))
      .groupBy(sql`to_char(${platformVisits.createdAt}, 'YYYY-MM-DD')`),
    db
      .select({
        hour: sql<number>`extract(hour from ${platformVisits.createdAt})::int`,
        visits: sql<number>`count(*)::int`,
      })
      .from(platformVisits)
      .where(gte(platformVisits.createdAt, thirtyDaysAgo))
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

  const visitsTodayChangePct =
    visitsYesterday === 0
      ? visitsToday > 0
        ? 100
        : 0
      : Math.round(((visitsToday - visitsYesterday) / visitsYesterday) * 100);

  const hourlyMap = new Map<number, { visits: number; uniqueUsers: number }>();
  for (const row of hourlyRows) {
    hourlyMap.set(row.hour, {
      visits: row.visits,
      uniqueUsers: row.uniqueUsers,
    });
  }

  const todayTrends: TrendDataPoint[] = [];
  const currentHour = now.getHours();
  for (let h = 0; h <= currentHour; h++) {
    const data = hourlyMap.get(h) || { visits: 0, uniqueUsers: 0 };
    const label = `${h.toString().padStart(2, "0")}:00`;
    todayTrends.push({
      label,
      visits: data.visits,
      uniqueUsers: data.uniqueUsers,
      timestamp: new Date(startOfToday.getTime() + h * 3600000).toISOString(),
    });
  }

  const daily30dMap = new Map<
    string,
    { visits: number; uniqueUsers: number }
  >();
  for (const row of daily30dRows) {
    daily30dMap.set(row.dateStr, {
      visits: row.visits,
      uniqueUsers: row.uniqueUsers,
    });
  }

  const sevenDaysTrends: TrendDataPoint[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const dateStr = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
    const data = daily30dMap.get(dateStr) || { visits: 0, uniqueUsers: 0 };
    sevenDaysTrends.push({
      label,
      visits: data.visits,
      uniqueUsers: data.uniqueUsers,
      timestamp: d.toISOString(),
    });
  }

  const thirtyDaysTrends: TrendDataPoint[] = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const dateStr = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
    const data = daily30dMap.get(dateStr) || { visits: 0, uniqueUsers: 0 };
    thirtyDaysTrends.push({
      label,
      visits: data.visits,
      uniqueUsers: data.uniqueUsers,
      timestamp: d.toISOString(),
    });
  }

  const peakHourMap = new Map<number, number>();
  let maxHourVisits = 1;
  for (const r of peakHourRows) {
    peakHourMap.set(r.hour, r.visits);
    if (r.visits > maxHourVisits) {
      maxHourVisits = r.visits;
    }
  }

  const peakHours: HourlyHeatmapPoint[] = [];
  for (let h = 0; h < 24; h++) {
    const visits = peakHourMap.get(h) || 0;
    const intensity = Math.round((visits / maxHourVisits) * 100);
    const label = `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`;
    peakHours.push({
      hour: h,
      label,
      visits,
      intensity,
    });
  }

  return {
    overview: {
      visitsToday,
      visitsYesterday,
      visitsTodayChangePct,
      uniqueUsersToday,
      visitsThisWeek,
      visitsThisMonth,
      onlineUsersNow,
      totalVisitsAllTime,
      topGroupName: null,
    },
    trends: {
      today: todayTrends,
      sevenDays: sevenDaysTrends,
      thirtyDays: thirtyDaysTrends,
    },
    groups: {
      today: [],
      sevenDays: [],
      thirtyDays: [],
    },
    branches: [],
    sections: [],
    peakHours,
    topStudents: [],
  };
}
