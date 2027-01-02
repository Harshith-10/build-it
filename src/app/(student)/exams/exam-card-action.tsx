"use client";

import { format } from "date-fns";
import { ArrowRight, CheckCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useJetStore } from "@/components/store/use-jet-store";
import { Button } from "@/components/ui/button";
import { getLocalTimeZoneName } from "@/lib/date-time";

interface ExamCardActionProps {
  examId: string;
  status: "upcoming" | "active" | "ended";
  effectiveStart: Date;
  isSubmitted?: boolean;
  isInProgress?: boolean;
  serverNowMs: number;
  resultsHref?: string;
  attendanceBlockedReason?:
    | "not_posted"
    | "marked_absent"
    | "not_marked_present"
    | null;
}

export function ExamCardAction({
  examId,
  status: initialStatus,
  effectiveStart,
  isSubmitted = false,
  isInProgress = false,
  serverNowMs,
  resultsHref,
  attendanceBlockedReason = null,
}: ExamCardActionProps) {
  const [status, setStatus] = useState(initialStatus);
  const [timeLeft, setTimeLeft] = useState<string | null>(null);
  const [serverOffsetMs] = useState(() => serverNowMs - Date.now());
  const router = useRouter();
  const { status: jetStatus } = useJetStore();

  useEffect(() => {
    // If already active or ended, do nothing
    if (status !== "upcoming") return;

    const targetTime = new Date(effectiveStart).getTime();

    const updateTimer = () => {
      const now = Date.now() + serverOffsetMs;
      const diff = targetTime - now;

      if (diff <= 0) {
        // Time to start!
        setStatus("active");
        setTimeLeft(null);
        router.refresh(); // Refresh server data to ensure consistency
        return;
      }

      // Check if within 15 minutes (15 * 60 * 1000 = 900000 ms)
      if (diff <= 900000) {
        const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((diff % (1000 * 60)) / 1000);
        setTimeLeft(
          `${minutes.toString().padStart(2, "0")}:${seconds
            .toString()
            .padStart(2, "0")}`,
        );
      } else {
        setTimeLeft(null);
      }
    };

    updateTimer(); // Initial call
    const interval = setInterval(updateTimer, 1000);

    return () => clearInterval(interval);
  }, [status, effectiveStart, router, serverOffsetMs]);

  // If exam is already submitted, show "Submitted" button with link to results
  if (isSubmitted) {
    return (
      <Button variant="secondary" className="w-full group" asChild>
        <Link href={resultsHref ?? `/exams/${examId}/results`}>
          <CheckCircle className="mr-2 h-4 w-4 text-green-500" />
          Submitted - View Results
        </Link>
      </Button>
    );
  }

  if (isInProgress) {
    if (attendanceBlockedReason) {
      return (
        <Button
          variant="outline"
          className="w-full cursor-not-allowed text-muted-foreground"
          disabled
        >
          {attendanceBlockedReason === "not_posted"
            ? "Waiting for Faculty Attendance"
            : "Attendance not marked, wait for faculty to post"}
        </Button>
      );
    }

    if (jetStatus === "offline") {
      return (
        <Button
          variant="secondary"
          className="w-full cursor-not-allowed"
          disabled
        >
          <span className="text-destructive font-medium">
            Jet Server Offline - Contact Admin
          </span>
        </Button>
      );
    }

    return (
      <Button
        className="w-full group bg-blue-600 hover:bg-blue-700 text-white"
        asChild
      >
        <Link href={`/exams/${examId}/onboarding`}>
          Resume Session
          <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-1" />
        </Link>
      </Button>
    );
  }

  if (status === "active") {
    if (attendanceBlockedReason) {
      return (
        <Button
          variant="outline"
          className="w-full cursor-not-allowed text-muted-foreground"
          disabled
        >
          {attendanceBlockedReason === "not_posted"
            ? "Waiting for Faculty Attendance"
            : "Attendance not marked, wait for faculty to post"}
        </Button>
      );
    }

    if (jetStatus === "offline") {
      return (
        <Button
          variant="secondary"
          className="w-full cursor-not-allowed"
          disabled
        >
          <span className="text-destructive font-medium">
            Jet Server Offline - Contact Admin
          </span>
        </Button>
      );
    }

    return (
      <Button className="w-full group" asChild>
        <Link href={`/exams/${examId}/onboarding`}>
          Start Exam
          <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-1" />
        </Link>
      </Button>
    );
  }

  if (status === "ended") {
    return (
      <Button
        variant="outline"
        className="w-full cursor-not-allowed text-muted-foreground"
        disabled
      >
        Exam Ended
      </Button>
    );
  }

  // UPCOMING
  if (timeLeft) {
    return (
      <Button
        variant="outline"
        className="w-full font-mono font-medium"
        disabled
      >
        Opens in {timeLeft}
      </Button>
    );
  }

  const tzName = (() => {
    return getLocalTimeZoneName();
  })();

  return (
    <Button variant="outline" className="w-full" disabled>
      Opens {format(effectiveStart, "MMM d, HH:mm")} {tzName}
    </Button>
  );
}
