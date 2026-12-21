import assert from "node:assert/strict";
import {
  buildAnalyticsWindows,
  buildDailyTrends,
  buildHourlyTrends,
  buildPeakHours,
  computeVisitsChangePct,
  formatLocalDateKey,
} from "../src/lib/analytics-time";

function run() {
  // 1. Calendar windows stay at local midnight across DST transitions
  // 2026-11-01 is fall-back (25h day in America/New_York); 2026-03-08 is spring-forward (23h day)
  const fallBackNextDay = new Date(2026, 10, 2, 9, 30, 0, 0);
  const fallBackWindows = buildAnalyticsWindows(fallBackNextDay);
  assert.equal(fallBackWindows.startOfToday.getHours(), 0);
  assert.equal(fallBackWindows.startOfYesterday.getHours(), 0);
  assert.equal(
    formatLocalDateKey(fallBackWindows.startOfYesterday),
    "2026-11-01",
  );
  assert.equal(
    formatLocalDateKey(fallBackWindows.sevenDaysStart),
    "2026-10-27",
  );
  assert.equal(
    formatLocalDateKey(fallBackWindows.thirtyDaysStart),
    "2026-10-04",
  );

  const springForwardNextDay = new Date(2026, 2, 9, 9, 30, 0, 0);
  const springWindows = buildAnalyticsWindows(springForwardNextDay);
  assert.equal(springWindows.startOfToday.getHours(), 0);
  assert.equal(springWindows.startOfYesterday.getHours(), 0);
  assert.equal(
    formatLocalDateKey(springWindows.startOfYesterday),
    "2026-03-08",
  );
  assert.equal(formatLocalDateKey(springWindows.sevenDaysStart), "2026-03-03");

  // 2. Local date key formatting uses local calendar date, not UTC date
  // Early morning (01:15 local) must still map to today's local date key
  const earlyMorning = new Date(2026, 11, 21, 1, 15, 0, 0);
  const lateNight = new Date(2026, 11, 21, 23, 45, 0, 0);
  assert.equal(formatLocalDateKey(earlyMorning), "2026-12-21");
  assert.equal(formatLocalDateKey(lateNight), "2026-12-21");

  // 3. Daily trend bucketing matches local YYYY-MM-DD keys and fills missing days with 0
  const earlyWindows = buildAnalyticsWindows(earlyMorning);
  const sevenDayTrends = buildDailyTrends(
    [
      { dateStr: "2026-12-15", visits: 12, uniqueUsers: 4 },
      { dateStr: "2026-12-21", visits: 5, uniqueUsers: 3 },
    ],
    earlyWindows,
    7,
    true,
  );
  assert.equal(sevenDayTrends.length, 7);
  assert.equal(sevenDayTrends[0].visits, 12);
  assert.equal(sevenDayTrends[0].uniqueUsers, 4);
  assert.equal(sevenDayTrends[3].visits, 0);
  assert.equal(sevenDayTrends[6].visits, 5);
  assert.equal(sevenDayTrends[6].uniqueUsers, 3);

  const thirtyDayTrends = buildDailyTrends([], earlyWindows, 30, false);
  assert.equal(thirtyDayTrends.length, 30);

  // 4. Hourly trends render 00:00 up to currentHour with exact local wall-clock hours
  const hourly = buildHourlyTrends(
    [
      { hour: 0, visits: 7, uniqueUsers: 2 },
      { hour: 1, visits: 3, uniqueUsers: 2 },
    ],
    earlyWindows,
  );
  assert.equal(hourly.length, 2);
  assert.equal(hourly[0].label, "00:00");
  assert.equal(hourly[0].visits, 7);
  assert.equal(hourly[1].label, "01:00");
  assert.equal(hourly[1].visits, 3);
  assert.equal(new Date(hourly[1].timestamp).getHours(), 1);

  // 5. Peak hours heatmap computes 24 buckets and normalized intensities
  const peak = buildPeakHours([
    { hour: 10, visits: 50 },
    { hour: 14, visits: 100 },
  ]);
  assert.equal(peak.length, 24);
  assert.equal(peak[0].label, "12 AM");
  assert.equal(peak[0].intensity, 0);
  assert.equal(peak[10].intensity, 50);
  assert.equal(peak[14].label, "2 PM");
  assert.equal(peak[14].intensity, 100);

  // 6. Percent change calculation handles zero yesterday and normal deltas
  assert.equal(computeVisitsChangePct(0, 0), 0);
  assert.equal(computeVisitsChangePct(10, 0), 100);
  assert.equal(computeVisitsChangePct(15, 10), 50);
  assert.equal(computeVisitsChangePct(5, 10), -50);

  console.log("Admin dashboard analytics tests passed.");
}

run();
