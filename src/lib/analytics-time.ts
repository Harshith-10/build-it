export type Timeframe = "today" | "7d" | "30d";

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
  };
  trends: {
    today: TrendDataPoint[];
    sevenDays: TrendDataPoint[];
    thirtyDays: TrendDataPoint[];
  };
  peakHours: HourlyHeatmapPoint[];
}

export interface AnalyticsWindows {
  year: number;
  month: number;
  day: number;
  currentHour: number;
  startOfToday: Date;
  startOfYesterday: Date;
  sevenDaysStart: Date;
  thirtyDaysStart: Date;
  fifteenMinsAgo: Date;
}

/**
 * Compute calendar-aligned query boundaries using local date components so DST
 * transitions (23h / 25h days) never shift midnight boundaries.
 */
export function buildAnalyticsWindows(
  now: Date = new Date(),
): AnalyticsWindows {
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();

  return {
    year,
    month,
    day,
    currentHour: now.getHours(),
    startOfToday: new Date(year, month, day, 0, 0, 0, 0),
    startOfYesterday: new Date(year, month, day - 1, 0, 0, 0, 0),
    sevenDaysStart: new Date(year, month, day - 6, 0, 0, 0, 0),
    thirtyDaysStart: new Date(year, month, day - 29, 0, 0, 0, 0),
    fifteenMinsAgo: new Date(now.getTime() - 15 * 60 * 1000),
  };
}

/**
 * Format a Date as YYYY-MM-DD in local calendar time to match PostgreSQL
 * `to_char(created_at, 'YYYY-MM-DD')` without UTC day-boundary drift.
 */
export function formatLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function computeVisitsChangePct(
  visitsToday: number,
  visitsYesterday: number,
): number {
  if (visitsYesterday === 0) {
    return visitsToday > 0 ? 100 : 0;
  }
  return Math.round(((visitsToday - visitsYesterday) / visitsYesterday) * 100);
}

export function buildHourlyTrends(
  rows: Array<{ hour: number; visits: number; uniqueUsers: number }>,
  windows: AnalyticsWindows,
): TrendDataPoint[] {
  const hourlyMap = new Map<number, { visits: number; uniqueUsers: number }>();
  for (const row of rows) {
    hourlyMap.set(row.hour, {
      visits: row.visits,
      uniqueUsers: row.uniqueUsers,
    });
  }

  const trends: TrendDataPoint[] = [];
  for (let h = 0; h <= windows.currentHour; h++) {
    const data = hourlyMap.get(h) || { visits: 0, uniqueUsers: 0 };
    trends.push({
      label: `${h.toString().padStart(2, "0")}:00`,
      visits: data.visits,
      uniqueUsers: data.uniqueUsers,
      timestamp: new Date(
        windows.year,
        windows.month,
        windows.day,
        h,
        0,
        0,
        0,
      ).toISOString(),
    });
  }
  return trends;
}

export function buildDailyTrends(
  rows: Array<{ dateStr: string; visits: number; uniqueUsers: number }>,
  windows: AnalyticsWindows,
  days: number,
  includeWeekday: boolean,
): TrendDataPoint[] {
  const dailyMap = new Map<string, { visits: number; uniqueUsers: number }>();
  for (const row of rows) {
    dailyMap.set(row.dateStr, {
      visits: row.visits,
      uniqueUsers: row.uniqueUsers,
    });
  }

  const trends: TrendDataPoint[] = [];
  const labelOptions: Intl.DateTimeFormatOptions = includeWeekday
    ? { weekday: "short", month: "short", day: "numeric" }
    : { month: "short", day: "numeric" };

  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(
      windows.year,
      windows.month,
      windows.day - i,
      0,
      0,
      0,
      0,
    );
    const dateStr = formatLocalDateKey(d);
    const data = dailyMap.get(dateStr) || { visits: 0, uniqueUsers: 0 };
    trends.push({
      label: d.toLocaleDateString("en-US", labelOptions),
      visits: data.visits,
      uniqueUsers: data.uniqueUsers,
      timestamp: d.toISOString(),
    });
  }

  return trends;
}

export function buildPeakHours(
  rows: Array<{ hour: number; visits: number }>,
): HourlyHeatmapPoint[] {
  const peakHourMap = new Map<number, number>();
  let maxHourVisits = 1;

  for (const r of rows) {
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

  return peakHours;
}
