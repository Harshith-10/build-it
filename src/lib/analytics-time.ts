export const ANALYTICS_TIME_ZONE = "Asia/Kolkata";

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
  timeZone: string;
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  currentHour: number; // 0-23
  startOfToday: Date;
  startOfYesterday: Date;
  sevenDaysStart: Date;
  thirtyDaysStart: Date;
  fifteenMinsAgo: Date;
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

  const parts = formatter.formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);

  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour") % 24,
    minute: read("minute"),
  };
}

/**
 * Resolve a wall-clock date/hour in `timeZone` to its exact UTC Date instant.
 * Two adjustment passes ensure accuracy across any IANA timezone or DST boundary.
 */
export function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  timeZone: string = ANALYTICS_TIME_ZONE,
): Date {
  const targetMs = Date.UTC(year, month - 1, day, hour, 0, 0, 0);
  let utcMs = targetMs;

  for (let pass = 0; pass < 2; pass++) {
    const zoned = getZonedParts(new Date(utcMs), timeZone);
    const zonedAsUtcMs = Date.UTC(
      zoned.year,
      zoned.month - 1,
      zoned.day,
      zoned.hour,
      zoned.minute,
      0,
      0,
    );
    const diffMs = targetMs - zonedAsUtcMs;
    if (diffMs === 0) break;
    utcMs += diffMs;
  }

  return new Date(utcMs);
}

/**
 * Step `offsetDays` calendar days from (year, month, day) and return normalized
 * calendar components without millisecond-drift issues.
 */
function shiftCalendarDate(
  year: number,
  month: number,
  day: number,
  offsetDays: number,
) {
  const shifted = new Date(Date.UTC(year, month - 1, day + offsetDays));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

export function formatCalendarDateKey(
  year: number,
  month: number,
  day: number,
): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function formatDateKeyInTimeZone(
  date: Date,
  timeZone: string = ANALYTICS_TIME_ZONE,
): string {
  const { year, month, day } = getZonedParts(date, timeZone);
  return formatCalendarDateKey(year, month, day);
}

/**
 * Compute calendar-aligned UTC instants for query boundaries in `timeZone`
 * (defaults to Asia/Kolkata), independent of the Node or DB process timezone.
 */
export function buildAnalyticsWindows(
  now: Date = new Date(),
  timeZone: string = ANALYTICS_TIME_ZONE,
): AnalyticsWindows {
  const { year, month, day, hour } = getZonedParts(now, timeZone);
  const yesterday = shiftCalendarDate(year, month, day, -1);
  const sevenDaysAgo = shiftCalendarDate(year, month, day, -6);
  const thirtyDaysAgo = shiftCalendarDate(year, month, day, -29);

  return {
    timeZone,
    year,
    month,
    day,
    currentHour: hour,
    startOfToday: zonedWallTimeToUtc(year, month, day, 0, timeZone),
    startOfYesterday: zonedWallTimeToUtc(
      yesterday.year,
      yesterday.month,
      yesterday.day,
      0,
      timeZone,
    ),
    sevenDaysStart: zonedWallTimeToUtc(
      sevenDaysAgo.year,
      sevenDaysAgo.month,
      sevenDaysAgo.day,
      0,
      timeZone,
    ),
    thirtyDaysStart: zonedWallTimeToUtc(
      thirtyDaysAgo.year,
      thirtyDaysAgo.month,
      thirtyDaysAgo.day,
      0,
      timeZone,
    ),
    fifteenMinsAgo: new Date(now.getTime() - 15 * 60 * 1000),
  };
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
      timestamp: zonedWallTimeToUtc(
        windows.year,
        windows.month,
        windows.day,
        h,
        windows.timeZone,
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

  const labelFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: windows.timeZone,
    ...(includeWeekday
      ? { weekday: "short", month: "short", day: "numeric" }
      : { month: "short", day: "numeric" }),
  });

  const trends: TrendDataPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const target = shiftCalendarDate(
      windows.year,
      windows.month,
      windows.day,
      -i,
    );
    const utcMidnight = zonedWallTimeToUtc(
      target.year,
      target.month,
      target.day,
      0,
      windows.timeZone,
    );
    const dateStr = formatCalendarDateKey(
      target.year,
      target.month,
      target.day,
    );
    const data = dailyMap.get(dateStr) || { visits: 0, uniqueUsers: 0 };

    trends.push({
      label: labelFormatter.format(utcMidnight),
      visits: data.visits,
      uniqueUsers: data.uniqueUsers,
      timestamp: utcMidnight.toISOString(),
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
