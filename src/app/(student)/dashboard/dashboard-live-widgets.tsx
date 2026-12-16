"use client";

import { ArrowRight, Calendar, Timer, Trophy } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { LocalDateTimeText } from "@/components/ui/local-date-time-text";

function getGreetingForHour(name: string, hour: number) {
  if (hour < 12) return `Good morning, ${name}! ☀️`;
  if (hour < 17) return `Good afternoon, ${name}! 🌤️`;
  return `Good evening, ${name}! 🌙`;
}

function splitCountdown(ms: number) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { days, hours, minutes, seconds };
}

/**
 * Renders a time-of-day greeting using the student's browser clock,
 * avoiding SSR timezone mismatches and updating while the tab stays open.
 */
export function LocalGreeting({ name }: { name: string }) {
  const [greeting, setGreeting] = useState<string | null>(null);

  useEffect(() => {
    const updateGreeting = () => {
      setGreeting(getGreetingForHour(name, new Date().getHours()));
    };

    updateGreeting();
    const interval = setInterval(updateGreeting, 60_000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        updateGreeting();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [name]);

  return (
    <h1 className="text-4xl font-bold tracking-tight">
      {greeting ?? `Welcome back, ${name}!`}
    </h1>
  );
}

interface NextExamBannerProps {
  examId: string;
  title: string;
  startMs: number;
  endMs: number;
  serverNowMs: number;
  durationMinutes: number | null;
}

/**
 * Displays the next upcoming or active exam with a live-ticking countdown
 * synced to server time and automatic transition when the exam window opens.
 */
export function NextExamBanner({
  examId,
  title,
  startMs,
  endMs,
  serverNowMs,
  durationMinutes,
}: NextExamBannerProps) {
  const router = useRouter();
  const [nowMs, setNowMs] = useState(serverNowMs);
  const refreshedPhaseRef = useRef<"start" | "end" | null>(null);

  useEffect(() => {
    setNowMs(serverNowMs);
    const offsetMs = serverNowMs - Date.now();
    const syncNow = () => setNowMs(Date.now() + offsetMs);

    syncNow();
    const interval = setInterval(syncNow, 1000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        syncNow();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [serverNowMs]);

  const status: "upcoming" | "active" | "ended" =
    nowMs < startMs ? "upcoming" : nowMs <= endMs ? "active" : "ended";

  useEffect(() => {
    if (
      status === "active" &&
      serverNowMs < startMs &&
      refreshedPhaseRef.current === null
    ) {
      refreshedPhaseRef.current = "start";
      router.refresh();
    } else if (status === "ended" && refreshedPhaseRef.current !== "end") {
      refreshedPhaseRef.current = "end";
      router.refresh();
    }
  }, [status, serverNowMs, startMs, router]);

  if (status === "ended") {
    return null;
  }

  const countdown =
    status === "upcoming" ? splitCountdown(startMs - nowMs) : null;

  const countdownUnits = countdown
    ? [
        ...(countdown.days > 0
          ? [
              {
                value: countdown.days,
                label: countdown.days === 1 ? "Day" : "Days",
              },
            ]
          : []),
        { value: countdown.hours, label: "Hours" },
        { value: countdown.minutes, label: "Mins" },
        { value: countdown.seconds, label: "Secs" },
      ]
    : [];

  return (
    <div className="relative overflow-hidden rounded-xl border bg-gradient-to-br from-primary/10 via-primary/5 to-background p-6">
      <div className="absolute top-0 right-0 w-48 h-48 opacity-5">
        <Trophy className="w-full h-full" />
      </div>
      <p className="text-xs font-semibold uppercase tracking-widest text-primary mb-2">
        {status === "active" ? "Active Exam" : "Upcoming Exam"}
      </p>
      <h2 className="text-xl font-bold mb-1">{title}</h2>
      <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground mb-4">
        <span className="flex items-center gap-1.5">
          <Calendar className="h-4 w-4" />
          <LocalDateTimeText
            value={startMs}
            options={{
              month: "short",
              day: "numeric",
              year: "numeric",
              hour: "numeric",
              minute: "2-digit",
            }}
          />
        </span>
        {durationMinutes != null && durationMinutes > 0 && (
          <span className="flex items-center gap-1.5">
            <Timer className="h-4 w-4" />
            {durationMinutes} mins
          </span>
        )}
      </div>

      {status === "upcoming" && countdown && (
        <div className="flex items-center gap-4 mb-4">
          <p className="text-sm text-muted-foreground">Starts in</p>
          {countdownUnits.map(({ value, label }) => (
            <div key={label} className="text-center">
              <div className="text-2xl font-bold tabular-nums">
                {String(value).padStart(2, "0")}
              </div>
              <div className="text-xs text-muted-foreground">{label}</div>
            </div>
          ))}
        </div>
      )}

      <Button asChild size="sm">
        <Link href={`/exams/${examId}/onboarding`}>
          {status === "active" ? "Start Exam" : "View Exam Details"}
          <ArrowRight className="ml-2 h-4 w-4" />
        </Link>
      </Button>
    </div>
  );
}
