import { eq, inArray } from "drizzle-orm";
import {
  BookOpen,
  Calendar,
  CheckCircle2,
  TrendingUp,
  Zap,
} from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { db } from "@/db";
import { examAssignments, examGroups, userGroupMembers } from "@/db/schema";
import { auth } from "@/lib/auth";
import {
  getExpiredAssignmentCompletedAt,
  getLatestEffectiveEndTime,
} from "@/lib/exam";
import { LocalGreeting, NextExamBanner } from "./dashboard-live-widgets";

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function DashboardPage() {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    redirect("/auth/sign-in");
  }

  const userId = session.user.id;
  const userName = session.user.name?.split(" ")[0] ?? "Student";
  const now = new Date();

  // ── Fetch group memberships ────────────────────────────────────────────────
  const memberships = await db.query.userGroupMembers.findMany({
    where: eq(userGroupMembers.userId, userId),
  });
  const userGroupIds = memberships.map((m) => m.groupId);

  // ── Fetch all assigned exams ───────────────────────────────────────────────
  const allExams =
    userGroupIds.length > 0
      ? await db.query.exams.findMany({
          with: {
            groups: {
              where: inArray(examGroups.groupId, userGroupIds),
            },
          },
        })
      : [];

  // ── Fetch assignment statuses ──────────────────────────────────────────────
  const assignments = await db.query.examAssignments.findMany({
    where: eq(examAssignments.userId, userId),
    columns: { examId: true, status: true, startedAt: true },
  });
  const assignmentMap = new Map(assignments.map((a) => [a.examId, a]));

  // ── Compute exam statuses ──────────────────────────────────────────────────
  const examsWithStatus = allExams
    .filter((exam) => exam.groups.length > 0)
    .map((exam) => {
      const slot = exam.groups[0];
      const effectiveStart = slot.startTime ?? exam.startTime;
      const effectiveEnd = slot.endTime ?? exam.endTime;

      let status: "upcoming" | "active" | "ended" = "active";
      if (now < effectiveStart) status = "upcoming";
      else if (now > effectiveEnd) status = "ended";

      const assignment = assignmentMap.get(exam.id);
      const fallbackEndTime = getLatestEffectiveEndTime(
        exam.endTime,
        exam.groups.map((g) => g.endTime),
      );
      const isAttemptExpired =
        assignment?.status === "in_progress" &&
        getExpiredAssignmentCompletedAt({
          startedAt: assignment.startedAt,
          durationMinutes: exam.durationMinutes,
          fallbackEndTime,
          now,
        }) !== null;

      return {
        ...exam,
        effectiveStart,
        effectiveEnd,
        status,
        isSubmitted: assignment?.status === "completed" || isAttemptExpired,
      };
    });

  // ── Stats ──────────────────────────────────────────────────────────────────
  const totalExams = examsWithStatus.length;
  const completedExams = examsWithStatus.filter((e) => e.isSubmitted).length;
  const upcomingExams = examsWithStatus.filter(
    (e) => e.status === "upcoming",
  ).length;

  // ── Next upcoming exam ─────────────────────────────────────────────────────
  const nextExam = examsWithStatus
    .filter(
      (e) =>
        !e.isSubmitted && (e.status === "upcoming" || e.status === "active"),
    )
    .sort((a, b) => a.effectiveStart.getTime() - b.effectiveStart.getTime())[0];

  // ── Recent activity (last 5 submitted exams) ───────────────────────────────
  const recentActivity = examsWithStatus
    .filter((e) => e.isSubmitted)
    .sort((a, b) => b.effectiveEnd.getTime() - a.effectiveEnd.getTime())
    .slice(0, 5);

  return (
    <ScrollArea className="h-full">
      <div className="flex flex-1 flex-col gap-6 w-full">
        {/* ── Header ── */}
        <div className="flex items-start justify-between flex-wrap gap-2">
          <div>
            <LocalGreeting name={userName} />
            <p className="text-muted-foreground mt-0.5">
              Stay consistent and keep improving every day.
            </p>
          </div>
        </div>

        {/* ── Upcoming exam banner ── */}
        {nextExam && (
          <NextExamBanner
            examId={nextExam.id}
            title={nextExam.title}
            startMs={nextExam.effectiveStart.getTime()}
            endMs={nextExam.effectiveEnd.getTime()}
            serverNowMs={now.getTime()}
            durationMinutes={nextExam.durationMinutes}
          />
        )}

        {/* ── Stats row ── */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            {
              label: "Total Exams",
              value: totalExams,
              sub: "All time",
              icon: BookOpen,
            },
            {
              label: "Completed",
              value: `${completedExams}/${totalExams}`,
              sub: `${
                totalExams > 0
                  ? `${Math.round((completedExams / totalExams) * 100)}%`
                  : "0%"
              }`,
              icon: CheckCircle2,
            },
            {
              label: "Upcoming",
              value: upcomingExams,
              sub:
                totalExams > 0
                  ? `${Math.round((upcomingExams / totalExams) * 100)}%`
                  : "0%",
              icon: Calendar,
            },
            {
              label: "Average Score",
              value: "—",
              sub: "Coming soon",
              icon: TrendingUp,
            },
          ].map(({ label, value, sub, icon: Icon }) => (
            <Card key={label}>
              <CardHeader>
                <div className="flex items-center justify-between text-muted-foreground">
                  <span className="text-sm font-medium">{label}</span>
                  <Icon className="h-4 w-4" />
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold">{value}</p>
              </CardContent>
              <CardFooter>
                <p className="text-xs text-muted-foreground">{sub}</p>
              </CardFooter>
            </Card>
          ))}
        </div>

        {/* ── Bottom two columns ── */}
        <div className="grid md:grid-cols-2 gap-6">
          {/* Code365 placeholder */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">
                  Today&apos;s Challenge (Code365)
                </CardTitle>
                <Badge variant="outline" className="text-xs">
                  Coming Soon
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col items-center justify-center py-8 gap-3 text-center">
                <div className="rounded-full bg-muted p-4">
                  <Zap className="h-6 w-6 text-muted-foreground" />
                </div>
                <p className="text-sm font-medium">
                  Daily challenges are on the way
                </p>
                <p className="text-xs text-muted-foreground max-w-xs">
                  Code365 is being built by another team. Check back soon for
                  your daily problem of the day.
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Recent activity */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">Recent Activity</CardTitle>
                <Link
                  href="/exams"
                  className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  View all
                </Link>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {recentActivity.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 gap-2 text-center px-4">
                  <div className="rounded-full bg-muted p-4">
                    <BookOpen className="h-6 w-6 text-muted-foreground" />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    No activity yet. Complete an exam to see it here.
                  </p>
                </div>
              ) : (
                <div className="divide-y">
                  {recentActivity.map((exam) => (
                    <div
                      key={exam.id}
                      className="flex items-center justify-between px-6 py-3 hover:bg-muted/50 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <CheckCircle2 className="h-4 w-4 text-green-500 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">
                            {exam.title}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Submitted
                          </p>
                        </div>
                      </div>
                      <Button variant="outline" size="sm" asChild>
                        <Link href={`/exams/${exam.id}/results`}>
                          View Results
                        </Link>
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </ScrollArea>
  );
}
