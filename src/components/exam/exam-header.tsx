"use client";

import { Clock, LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { finishExam } from "@/actions/student/exams/exam-lifecycle";
import { type ExamTimingSnapshot, resolveAutoSubmitRetry } from "@/lib/exam";
import { clearExamStorage } from "@/stores/exam-store";
import { stopShieldItLockdown } from "@/lib/shieldit/shieldit-client";
import { SidebarTrigger } from "@/components/animate-ui/components/radix/sidebar";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";

interface ExamHeaderProps {
  user: {
    name: string;
    image?: string;
  };
  timeLeft: string;
  hardDeadlineReached: boolean;
  graceExpired: boolean;
  examTitle: string;
  assignmentId: string;
  onTimingSync?: (timing: ExamTimingSnapshot) => void;
}

export function ExamHeader({
  user,
  timeLeft,
  hardDeadlineReached,
  graceExpired,
  examTitle,
  assignmentId,
  onTimingSync,
}: ExamHeaderProps) {
  const router = useRouter();
  const [isFinishing, setIsFinishing] = useState(false);
  const [hasAutoSubmitted, setHasAutoSubmitted] = useState(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSubmitAttemptsRef = useRef(0);

  const [showConfirmDialog, setShowConfirmDialog] = useState(false);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
      }
    };
  }, []);

  const scheduleAutoSubmitRetry = useCallback(
    (isEarlyRejection: boolean, remainingMs?: number) => {
      const decision = resolveAutoSubmitRetry({
        attemptNumber: autoSubmitAttemptsRef.current,
        isEarlyRejection,
        remainingMs,
      });
      autoSubmitAttemptsRef.current = decision.nextAttemptCount;
      if (!decision.shouldRetry || decision.delayMs === null) return;

      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
      }

      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null;
        setHasAutoSubmitted(false);
      }, decision.delayMs);
    },
    [],
  );

  const submitExam = useCallback(
    async (force: boolean = false) => {
      if (isFinishing) return;

      if (force) {
        autoSubmitAttemptsRef.current += 1;
      }

      setIsFinishing(true);
      toast.info(force ? "Time's up! Submitting exam..." : "Finishing exam...");

      try {
        const result = await finishExam({
          assignmentId,
          source: force ? "auto" : "manual",
        });

        if (result.success && result.redirectPath) {
          clearExamStorage();

          // Restore student extensions upon valid submission
          await stopShieldItLockdown(assignmentId).catch(() => {});

          toast.success("Exam submitted successfully. Extensions restored.");
          router.push(result.redirectPath);
          return;
        }

        if (result.timing?.timing) {
          onTimingSync?.(result.timing.timing);
        }

        toast.error(result.error || "Failed to submit exam");

        // Resynced server clock on early rejection prevents tight retry loops.
        if (force) {
          scheduleAutoSubmitRetry(
            result.timing?.timing?.phase === "before_deadline",
            result.timing?.timing?.remainingMs,
          );
        }
        setIsFinishing(false);
      } catch {
        toast.error("Network error while submitting exam. Retrying...");
        if (force) {
          scheduleAutoSubmitRetry(false);
        }
        setIsFinishing(false);
      }
    },
    [assignmentId, isFinishing, onTimingSync, router, scheduleAutoSubmitRetry],
  );

  useEffect(() => {
    if (!hardDeadlineReached || hasAutoSubmitted) return;

    setHasAutoSubmitted(true);
    submitExam(true);
  }, [hardDeadlineReached, hasAutoSubmitted, submitExam]);

  const handleFinishClick = () => setShowConfirmDialog(true);
  const handleConfirmFinish = () => {
    setShowConfirmDialog(false);
    submitExam(false);
  };

  return (
    <>
      <header className="relative flex w-full items-center justify-between border-b bg-background px-4 py-2">
        {/* Left Section */}
        <div className="flex items-center gap-4">
          <SidebarTrigger />
          <div className="h-6 w-px bg-border hidden sm:block"></div>
          <h1 className="text-sm font-semibold hidden sm:block">{examTitle}</h1>
        </div>

        {/* Center Section - Absolute Positioning */}
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <div className="flex items-center gap-2 rounded-md border bg-muted/50 px-3 py-1.5 font-mono text-sm font-medium">
            <Clock className="h-4 w-4 text-muted-foreground" />
            <span
              className={
                hardDeadlineReached || graceExpired ? "text-red-500" : ""
              }
            >
              {timeLeft}
            </span>
          </div>
        </div>

        {/* Right Section */}
        <div className="flex items-center gap-4">
          <Button
            variant="destructive"
            size="sm"
            className="gap-2"
            onClick={handleFinishClick}
            disabled={isFinishing}
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">
              {isFinishing ? "Submitting..." : "End Exam"}
            </span>
          </Button>
          <div className="flex items-center gap-2 border-l pl-4">
            <div className="hidden text-right sm:block">
              <p className="text-sm font-medium leading-none">{user.name}</p>
              <p className="text-xs text-muted-foreground">Student</p>
            </div>
            <Avatar className="h-8 w-8">
              <AvatarImage src={user.image} alt={user.name} />
              <AvatarFallback>{user.name.charAt(0)}</AvatarFallback>
            </Avatar>
          </div>
        </div>
      </header>

      <AlertDialog open={showConfirmDialog} onOpenChange={setShowConfirmDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. This will permanently submit your
              exam and you won't be able to change your answers.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmFinish}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              End Exam
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
