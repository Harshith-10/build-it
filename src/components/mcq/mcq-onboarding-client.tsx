"use client";

import {
  AlertTriangle,
  Clock,
  ListChecks,
  Monitor,
  Shield,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { initializeMcqAttempt } from "@/actions/student/mcq";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function McqOnboardingClient({
  exam,
  isResume,
}: {
  exam: {
    id: string;
    title: string;
    description: string | null;
    durationMinutes: number;
    timePerQuestionMinutes?: number | null;
    questionCount: number;
    totalMarks: number;
  };
  isResume: boolean;
}) {
  const router = useRouter();
  const [showRulesDialog, setShowRulesDialog] = useState(!isResume);
  const [acknowledged, setAcknowledged] = useState(isResume);
  const [isLoading, setIsLoading] = useState(false);

  const handleStart = async () => {
    if (!acknowledged) return;

    try {
      await document.documentElement.requestFullscreen();
    } catch {
      toast.error(
        "Fullscreen is required to take this MCQ exam. Please allow fullscreen.",
      );
      return;
    }

    setIsLoading(true);
    try {
      const res = await initializeMcqAttempt(exam.id);
      if (res.alreadyCompleted && res.redirectPath) {
        router.push(res.redirectPath);
        return;
      }
      if (res.success && res.attemptId) {
        toast.success(isResume ? "Resuming MCQ exam..." : "MCQ exam started.");
        router.push(`/mcq/${exam.id}/session`);
      } else {
        await document.exitFullscreen().catch(() => {});
        toast.error(res.error || "Failed to start MCQ exam.");
      }
    } catch (err) {
      console.error(err);
      await document.exitFullscreen().catch(() => {});
      toast.error("An unexpected error occurred.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <>
      <Dialog
        open={showRulesDialog}
        onOpenChange={(open) => {
          if (open) setShowRulesDialog(true);
        }}
      >
        <DialogContent className="sm:max-w-xl" showCloseButton={false}>
          <DialogHeader className="items-center text-center">
            <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/30">
              <AlertTriangle className="h-6 w-6 text-amber-600 dark:text-amber-400" />
            </div>
            <DialogTitle className="text-xl">
              Mandatory MCQ Exam Rules
            </DialogTitle>
            <DialogDescription>
              Read these rules carefully before starting.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-sm text-muted-foreground max-h-[60vh] overflow-y-auto pr-1">
            <div className="rounded-lg border bg-muted/40 p-3.5 text-foreground">
              <div className="font-semibold">{exam.title}</div>
              <div className="text-xs text-muted-foreground mt-1">
                {exam.durationMinutes} minutes
                {exam.timePerQuestionMinutes
                  ? ` · ${exam.timePerQuestionMinutes} min/question`
                  : ""}{" "}
                · {exam.questionCount} questions · {exam.totalMarks} marks · No
                Negative Marking
              </div>
            </div>

            <div className="rounded-lg border p-3.5 space-y-2">
              <p className="font-semibold text-foreground">Guidelines</p>
              <ul className="list-disc pl-5 space-y-1.5 text-xs">
                <li>
                  Your selected answers are auto-saved immediately to the
                  server.
                </li>
                <li>
                  Stay in fullscreen mode and keep this window focused. Tab
                  switches, window blur, and exiting fullscreen are recorded.
                </li>
                <li>
                  3 severe security violations will automatically terminate your
                  attempt with a score of 0.
                </li>
                <li>
                  Your score is shown immediately on submit; the answer key
                  unlocks after the exam window ends.
                </li>
                {exam.timePerQuestionMinutes && (
                  <li>
                    Each question has a{" "}
                    <strong>{exam.timePerQuestionMinutes}-minute</strong> timer
                    and automatically advances when time expires.
                  </li>
                )}
              </ul>
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              className="w-full"
              onClick={() => {
                setAcknowledged(true);
                setShowRulesDialog(false);
              }}
            >
              I Understand and Agree
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Card className="w-full max-w-lg shadow-lg">
        <CardHeader className="text-center space-y-1.5">
          <CardTitle className="text-2xl">{exam.title}</CardTitle>
          {exam.description && (
            <CardDescription className="whitespace-pre-wrap">
              {exam.description}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-lg border p-3 bg-muted/30">
              <Clock className="h-4 w-4 mx-auto mb-1 text-muted-foreground" />
              <div className="text-sm font-semibold">
                {exam.durationMinutes} mins
              </div>
              <div className="text-[11px] text-muted-foreground">Duration</div>
            </div>
            <div className="rounded-lg border p-3 bg-muted/30">
              <ListChecks className="h-4 w-4 mx-auto mb-1 text-muted-foreground" />
              <div className="text-sm font-semibold">
                {exam.questionCount} Qs
              </div>
              <div className="text-[11px] text-muted-foreground">Questions</div>
            </div>
            <div className="rounded-lg border p-3 bg-muted/30">
              <Shield className="h-4 w-4 mx-auto mb-1 text-muted-foreground" />
              <div className="text-sm font-semibold">{exam.totalMarks}</div>
              <div className="text-[11px] text-muted-foreground">
                Total Marks
              </div>
            </div>
          </div>

          <Alert>
            <Monitor className="h-4 w-4" />
            <AlertTitle>Fullscreen Proctoring Enabled</AlertTitle>
            <AlertDescription className="text-xs">
              No negative marking applies. Clicking the button below will enter
              fullscreen and begin your timed MCQ session.
            </AlertDescription>
          </Alert>
        </CardContent>
        <CardFooter className="flex flex-col gap-2">
          <Button
            className="w-full"
            size="lg"
            disabled={!acknowledged || isLoading}
            onClick={handleStart}
          >
            {isLoading
              ? "Preparing Exam..."
              : isResume
                ? "Resume Fullscreen Exam"
                : "Start MCQ Exam"}
          </Button>
          {!acknowledged && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowRulesDialog(true)}
            >
              Review Mandatory Rules
            </Button>
          )}
        </CardFooter>
      </Card>
    </>
  );
}
