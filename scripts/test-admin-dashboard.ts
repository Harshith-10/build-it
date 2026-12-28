import assert from "node:assert/strict";
import {
  ANALYTICS_TIME_ZONE,
  buildAnalyticsWindows,
  buildDailyTrends,
  buildHourlyTrends,
  buildPeakHours,
  computeVisitsChangePct,
  formatDateKeyInTimeZone,
  zonedWallTimeToUtc,
} from "../src/lib/analytics-time";

function run() {
  // 1. IST windows are identical regardless of Node process TZ
  // 2026-12-21T08:30:00.000Z === 2026-12-21 14:00:00 IST (+05:30)
  const sampleInstant = new Date("2026-12-21T08:30:00.000Z");
  const istWindows = buildAnalyticsWindows(sampleInstant, ANALYTICS_TIME_ZONE);
  assert.equal(istWindows.year, 2026);
  assert.equal(istWindows.month, 12);
  assert.equal(istWindows.day, 21);
  assert.equal(istWindows.currentHour, 14);
  assert.equal(
    istWindows.startOfToday.toISOString(),
    "2026-12-20T18:30:00.000Z",
  );
  assert.equal(
    istWindows.startOfYesterday.toISOString(),
    "2026-12-19T18:30:00.000Z",
  );
  assert.equal(
    istWindows.sevenDaysStart.toISOString(),
    "2026-12-14T18:30:00.000Z",
  );
  assert.equal(
    istWindows.thirtyDaysStart.toISOString(),
    "2026-11-21T18:30:00.000Z",
  );

  // 2. Early-morning IST (02:15 IST = previous day 20:45 UTC) stays on IST calendar day
  const earlyIst = new Date("2026-12-20T20:45:00.000Z");
  assert.equal(
    formatDateKeyInTimeZone(earlyIst, ANALYTICS_TIME_ZONE),
    "2026-12-21",
  );
  const earlyIstWindows = buildAnalyticsWindows(earlyIst, ANALYTICS_TIME_ZONE);
  assert.equal(earlyIstWindows.day, 21);
  assert.equal(earlyIstWindows.currentHour, 2);
  assert.equal(
    earlyIstWindows.startOfToday.toISOString(),
    "2026-12-20T18:30:00.000Z",
  );

  // 3. DST zones stay exact on spring-forward (23h) and fall-back (25h) days
  const nyFallBackNextDay = new Date("2026-11-02T14:30:00.000Z"); // 09:30 EST
  const nyFallWindows = buildAnalyticsWindows(
    nyFallBackNextDay,
    "America/New_York",
  );
  assert.equal(
    formatDateKeyInTimeZone(nyFallWindows.startOfYesterday, "America/New_York"),
    "2026-11-01",
  );
  assert.equal(
    zonedWallTimeToUtc(2026, 11, 1, 0, "America/New_York").toISOString(),
    "2026-11-01T04:00:00.000Z",
  );

  const nySpringNextDay = new Date("2026-03-09T13:30:00.000Z"); // 09:30 EDT
  const nySpringWindows = buildAnalyticsWindows(
    nySpringNextDay,
    "America/New_York",
  );
  assert.equal(
    formatDateKeyInTimeZone(
      nySpringWindows.startOfYesterday,
      "America/New_York",
    ),
    "2026-03-08",
  );
  assert.equal(
    zonedWallTimeToUtc(2026, 3, 8, 0, "America/New_York").toISOString(),
    "2026-03-08T05:00:00.000Z",
  );

  // 4. Daily trend bucketing matches IST YYYY-MM-DD keys and fills missing days with 0
  const sevenDayTrends = buildDailyTrends(
    [
      { dateStr: "2026-12-15", visits: 12, uniqueUsers: 4 },
      { dateStr: "2026-12-21", visits: 5, uniqueUsers: 3 },
    ],
    earlyIstWindows,
    7,
    true,
  );
  assert.equal(sevenDayTrends.length, 7);
  assert.equal(sevenDayTrends[0].visits, 12);
  assert.equal(sevenDayTrends[0].uniqueUsers, 4);
  assert.equal(sevenDayTrends[3].visits, 0);
  assert.equal(sevenDayTrends[6].visits, 5);
  assert.equal(sevenDayTrends[6].uniqueUsers, 3);
  assert.equal(sevenDayTrends[6].timestamp, "2026-12-20T18:30:00.000Z");

  const thirtyDayTrends = buildDailyTrends([], earlyIstWindows, 30, false);
  assert.equal(thirtyDayTrends.length, 30);

  // 5. Hourly trends render 00:00..currentHour IST with exact IST timestamps
  const hourly = buildHourlyTrends(
    [
      { hour: 0, visits: 7, uniqueUsers: 2 },
      { hour: 1, visits: 3, uniqueUsers: 2 },
    ],
    earlyIstWindows,
  );
  assert.equal(hourly.length, 3);
  assert.equal(hourly[0].label, "00:00");
  assert.equal(hourly[0].timestamp, "2026-12-20T18:30:00.000Z");
  assert.equal(hourly[1].label, "01:00");
  assert.equal(hourly[1].visits, 3);
  assert.equal(hourly[1].timestamp, "2026-12-20T19:30:00.000Z");

  // 6. Peak hours heatmap computes 24 buckets and normalized intensities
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

  // 7. Percent change calculation handles zero yesterday and normal deltas
  assert.equal(computeVisitsChangePct(0, 0), 0);
  assert.equal(computeVisitsChangePct(10, 0), 100);
  assert.equal(computeVisitsChangePct(15, 10), 50);
  assert.equal(computeVisitsChangePct(5, 10), -50);

  console.log("Admin dashboard analytics tests passed.");
}

run();
