"use client";

import { ArrowRight, CheckCircle, Lock } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

interface StudentMcqCardActionProps {
  examId: string;
  status: "upcoming" | "active" | "ended";
  effectiveStart: Date | string;
  attemptStatus: "not_started" | "in_progress" | "completed";
  attendanceLocked: boolean;
  serverNowMs: number;
}

export function StudentMcqCardAction({
  examId,
  status: initialStatus,
  effectiveStart,
  attemptStatus,
  attendanceLocked,
  serverNowMs,
}: StudentMcqCardActionProps) {
  const [status, setStatus] = useState(initialStatus);
  const [timeLeft, setTimeLeft] = useState<string | null>(null);
  const [serverOffsetMs] = useState(() => serverNowMs - Date.now());
  const router = useRouter();

  useEffect(() => {
    if (status !== "upcoming") return;
    const targetTime = new Date(effectiveStart).getTime();

    const updateTimer = () => {
      const now = Date.now() + serverOffsetMs;
      const diff = targetTime - now;

      if (diff <= 0) {
        setStatus("active");
        setTimeLeft(null);
        router.refresh();
        return;
      }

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

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [status, effectiveStart, router, serverOffsetMs]);

  if (attemptStatus === "completed") {
    return (
      <Button variant="secondary" className="w-full" asChild>
        <Link href={`/mcq/${examId}/results`}>
          <CheckCircle className="mr-2 h-4 w-4 text-emerald-500" />
          Submitted - View Results
        </Link>
      </Button>
    );
  }

  if (attendanceLocked) {
    return (
      <Button
        variant="secondary"
        className="w-full cursor-not-allowed"
        disabled
      >
        <Lock className="mr-2 h-4 w-4 text-destructive" />
        Marked Absent (Locked)
      </Button>
    );
  }

  if (attemptStatus === "in_progress" && status === "active") {
    return (
      <Button className="w-full" asChild>
        <Link href={`/mcq/${examId}/onboarding`}>
          Resume Exam
          <ArrowRight className="ml-2 h-4 w-4" />
        </Link>
      </Button>
    );
  }

  if (status === "active") {
    return (
      <Button className="w-full" asChild>
        <Link href={`/mcq/${examId}/onboarding`}>
          Start MCQ Exam
          <ArrowRight className="ml-2 h-4 w-4" />
        </Link>
      </Button>
    );
  }

  if (status === "upcoming") {
    return (
      <Button variant="outline" className="w-full" disabled>
        {timeLeft ? `Starts in ${timeLeft}` : "Upcoming"}
      </Button>
    );
  }

  return (
    <Button variant="secondary" className="w-full" disabled>
      Exam Ended
    </Button>
  );
}
