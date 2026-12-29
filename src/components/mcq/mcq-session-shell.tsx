"use client";

import {
  AlertTriangle,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Loader2,
  LogOut,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  checkMcqAttendanceStatus,
  finishMcqAttempt,
  getMcqTimingSnapshot,
  saveMcqAnswer,
} from "@/actions/student/mcq";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { McqOptionKey, McqQuestionType } from "@/db/schema/mcq";
import type { ExamTimingSnapshot } from "@/lib/exam";
import { resolveAutoSubmitRetry } from "@/lib/exam";
import { sortMcqOptions } from "@/lib/mcq";
import {
  stopShieldItLockdown,
  useShieldIt,
} from "@/lib/shieldit/shieldit-client";
import { cn } from "@/lib/utils";
import { McqMarkdown } from "./mcq-markdown";

export interface McqSessionQuestion {
  questionId: string;
  questionText: string;
  questionType: McqQuestionType;
  options: Array<{
    canonicalKey: McqOptionKey;
    displayLabel: string; // "A", "B", "C", "D"
    text: string;
  }>;
  initialSelectedOptions: McqOptionKey[];
  initialMarkedForReview: boolean;
}

interface McqSessionShellProps {
  examId: string;
  examTitle: string;
  marksPerQuestion: number;
  timePerQuestionMinutes?: number | null;
  attemptId: string;
  user: {
    name: string;
    image?: string | null;
  };
  timingSnapshot: ExamTimingSnapshot;
  questions: McqSessionQuestion[];
  requireShieldIt?: boolean;
}

function formatCountdown(ms: number): string {
  const safeMs = Math.max(0, ms);
  const hours = Math.floor(safeMs / (1000 * 60 * 60));
  const minutes = Math.floor((safeMs % (1000 * 60 * 60)) / (1000 * 60));
  const seconds = Math.floor((safeMs % (1000 * 60)) / 1000);

  return `${hours.toString().padStart(2, "0")}:${minutes
    .toString()
    .padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
}

function formatQuestionCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

export function McqSessionShell({
  examId,
  examTitle,
  marksPerQuestion,
  timePerQuestionMinutes,
  attemptId,
  user,
  timingSnapshot,
  questions,
  requireShieldIt = true,
}: McqSessionShellProps) {
  const router = useRouter();
  const isMasterEnabled = process.env.NEXT_PUBLIC_ENABLE_SHIELDIT !== "false";
  const isShieldItRequired = isMasterEnabled && requireShieldIt;

  const {
    violations,
    isInstalled,
    isLockdownActive,
    startLockdown,
    checkStatus,
  } = useShieldIt(examId);

  const [isCheckingExtension, setIsCheckingExtension] = useState(false);
  const [copiedExtensionsUrl, setCopiedExtensionsUrl] = useState(false);

  const handleManualRecheck = async () => {
    setIsCheckingExtension(true);
    try {
      const status = await checkStatus();
      if (status.installed) {
        toast.success("ShieldIt detected! Resuming examination...");
      } else {
        toast.error("ShieldIt is still not detected", {
          description:
            "Please ensure the toggle is ON in chrome://extensions and try again.",
        });
      }
    } catch {
      toast.error(
        "Extension check timed out. Please verify ShieldIt is turned ON.",
      );
    } finally {
      setIsCheckingExtension(false);
    }
  };

  const handleCopyExtensionsUrl = async () => {
    const textToCopy = "chrome://extensions";
    let copied = false;

    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      window.isSecureContext
    ) {
      try {
        await navigator.clipboard.writeText(textToCopy);
        copied = true;
      } catch {}
    }

    if (!copied && typeof document !== "undefined") {
      try {
        const textArea = document.createElement("textarea");
        textArea.value = textToCopy;
        textArea.style.position = "fixed";
        textArea.style.left = "-9999px";
        textArea.style.top = "-9999px";
        textArea.setAttribute("readonly", "");
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        copied = document.execCommand("copy");
        document.body.removeChild(textArea);
      } catch {}
    }

    if (copied) {
      setCopiedExtensionsUrl(true);
      toast.success("Copied 'chrome://extensions' to clipboard!", {
        description:
          "Open a new tab (Ctrl+T / Cmd+T), paste into address bar, and toggle ShieldIt ON.",
      });
      setTimeout(() => setCopiedExtensionsUrl(false), 3000);
    } else {
      toast.info(
        "Please open chrome://extensions in a new tab to manage extensions.",
      );
    }
  };

  useEffect(() => {
    if (isShieldItRequired && isInstalled && !isLockdownActive) {
      startLockdown(examId, false).catch(() => {});
    }
  }, [
    isShieldItRequired,
    isInstalled,
    isLockdownActive,
    examId,
    startLockdown,
  ]);

  useEffect(() => {
    if (violations.length > 0) {
      const latest = violations[violations.length - 1];
      toast.warning(`Security Notice: ${latest.message || latest.type}`);
    }
  }, [violations]);
  const perQuestionTotalSec =
    timePerQuestionMinutes && timePerQuestionMinutes > 0
      ? Math.max(1, Math.round(timePerQuestionMinutes * 60))
      : null;
  const timerStorageKey = `mcq-qtimer-${attemptId}`;
  const indexStorageKey = `mcq-qidx-${attemptId}`;

  const [questionSecondsMap, setQuestionSecondsMap] = useState<
    Record<string, number>
  >(() => {
    const defaults: Record<string, number> = {};
    if (perQuestionTotalSec === null) return defaults;
    for (const q of questions) {
      defaults[q.questionId] = perQuestionTotalSec;
    }
    if (typeof window !== "undefined") {
      try {
        const raw = window.sessionStorage.getItem(timerStorageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          for (const q of questions) {
            const v = parsed[q.questionId];
            if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
              defaults[q.questionId] = Math.min(
                perQuestionTotalSec,
                Math.floor(v),
              );
            }
          }
        }
      } catch {
        // Ignore storage errors
      }
    }
    return defaults;
  });

  const [currentIndex, setCurrentIndex] = useState(() => {
    if (typeof window !== "undefined" && perQuestionTotalSec !== null) {
      try {
        const rawIdx = window.sessionStorage.getItem(indexStorageKey);
        const parsedIdx =
          rawIdx !== null ? Number.parseInt(rawIdx, 10) : Number.NaN;
        if (
          Number.isInteger(parsedIdx) &&
          parsedIdx >= 0 &&
          parsedIdx < questions.length
        ) {
          return parsedIdx;
        }
      } catch {
        // Ignore storage errors
      }
    }
    return 0;
  });
  const [answers, setAnswers] = useState<Record<string, McqOptionKey[]>>(() => {
    const map: Record<string, McqOptionKey[]> = {};
    for (const q of questions) {
      map[q.questionId] = q.initialSelectedOptions;
    }
    return map;
  });
  const [markedMap, setMarkedMap] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    for (const q of questions) {
      map[q.questionId] = q.initialMarkedForReview;
    }
    return map;
  });

  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">(
    "saved",
  );
  const [timing, setTiming] = useState(timingSnapshot);
  const [serverOffsetMs, setServerOffsetMs] = useState(
    timingSnapshot.serverNowMs - Date.now(),
  );
  const [syncedNowMs, setSyncedNowMs] = useState(
    Date.now() + (timingSnapshot.serverNowMs - Date.now()),
  );
  const [isFinishing, setIsFinishing] = useState(false);
  const [hasAutoSubmitted, setHasAutoSubmitted] = useState(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSubmitAttemptsRef = useRef(0);
  const [showSubmitDialog, setShowSubmitDialog] = useState(false);
  const reportedShieldItDisableRef = useRef(false);

  useEffect(() => {
    if (!isShieldItRequired || isFinishing) return;
    if (isInstalled === true) {
      reportedShieldItDisableRef.current = false;
      return;
    }
    if (isInstalled === false && !reportedShieldItDisableRef.current) {
      reportedShieldItDisableRef.current = true;
      window.dispatchEvent(
        new CustomEvent("shieldit:violation", {
          detail: {
            type: "EXTENSION_DISABLED",
            message: "ShieldIt Proctor extension was disabled or turned off.",
          },
        }),
      );
    }
  }, [isInstalled, isFinishing, isShieldItRequired]);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setSyncedNowMs(Date.now() + serverOffsetMs);
    const interval = setInterval(() => {
      setSyncedNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => clearInterval(interval);
  }, [serverOffsetMs]);

  useEffect(() => {
    let disposed = false;
    const syncTiming = async () => {
      const res = await getMcqTimingSnapshot(attemptId);
      if (!disposed && res.success && res.timing) {
        setTiming(res.timing);
        setServerOffsetMs(res.timing.serverNowMs - Date.now());
      }
    };
    const interval = setInterval(syncTiming, 60000);
    return () => {
      disposed = true;
      clearInterval(interval);
    };
  }, [attemptId]);

  useEffect(() => {
    let disposed = false;
    const checkAttendance = async () => {
      const res = await checkMcqAttendanceStatus(attemptId);
      if (!disposed && res.locked) {
        window.location.assign(`/mcq/${examId}/onboarding`);
      }
    };
    const initial = setTimeout(checkAttendance, 15000);
    const interval = setInterval(checkAttendance, 30000);
    return () => {
      disposed = true;
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [attemptId, examId]);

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
    async (force = false) => {
      if (isFinishing) return;
      if (force) {
        autoSubmitAttemptsRef.current += 1;
      }
      setIsFinishing(true);
      toast.info(
        force ? "Time's up! Submitting MCQ exam..." : "Submitting exam...",
      );

      try {
        const res = await finishMcqAttempt({
          attemptId,
          source: force ? "auto" : "manual",
        });

        if (res.success && res.redirectPath) {
          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("mcq-submitting"));
            try {
              window.sessionStorage.removeItem(timerStorageKey);
              window.sessionStorage.removeItem(indexStorageKey);
            } catch {
              // Ignore storage errors
            }
          }
          if (isShieldItRequired) {
            await stopShieldItLockdown(examId).catch(() => {});
          }
          if (document.fullscreenElement) {
            await document.exitFullscreen().catch(() => {});
          }
          toast.success("MCQ exam submitted successfully.");
          router.push(res.redirectPath);
          return;
        }

        if (res.timing) {
          setTiming(res.timing);
          setServerOffsetMs(res.timing.serverNowMs - Date.now());
          setSyncedNowMs(res.timing.serverNowMs);
        }

        toast.error(res.error || "Failed to submit exam");
        setIsFinishing(false);
        if (force) {
          scheduleAutoSubmitRetry(
            res.timing?.phase === "before_deadline",
            res.timing?.remainingMs,
          );
        }
      } catch {
        toast.error("Network error while submitting exam. Retrying...");
        setIsFinishing(false);
        if (force) {
          scheduleAutoSubmitRetry(false);
        }
      }
    },
    [
      attemptId,
      examId,
      indexStorageKey,
      isFinishing,
      isShieldItRequired,
      router,
      scheduleAutoSubmitRetry,
      timerStorageKey,
    ],
  );

  const hardDeadlineReached = syncedNowMs >= timing.deadlineMs;
  const timeLeft = formatCountdown(timing.deadlineMs - syncedNowMs);

  useEffect(() => {
    if (!hardDeadlineReached || hasAutoSubmitted) return;
    setHasAutoSubmitted(true);
    submitExam(true);
  }, [hardDeadlineReached, hasAutoSubmitted, submitExam]);

  const currentQuestion = questions[currentIndex];
  const currentQuestionId = currentQuestion?.questionId;
  const currentQuestionSeconds =
    perQuestionTotalSec !== null && currentQuestionId
      ? (questionSecondsMap[currentQuestionId] ?? perQuestionTotalSec)
      : null;
  const isCurrentExpired =
    perQuestionTotalSec !== null && currentQuestionSeconds === 0;
  const isInteractionLocked =
    isCurrentExpired ||
    hardDeadlineReached ||
    isFinishing ||
    (isShieldItRequired && isInstalled === false);

  useEffect(() => {
    if (perQuestionTotalSec === null || typeof window === "undefined") return;
    try {
      window.sessionStorage.setItem(
        timerStorageKey,
        JSON.stringify(questionSecondsMap),
      );
      window.sessionStorage.setItem(indexStorageKey, String(currentIndex));
    } catch {
      // Ignore storage errors
    }
  }, [
    currentIndex,
    indexStorageKey,
    perQuestionTotalSec,
    questionSecondsMap,
    timerStorageKey,
  ]);

  useEffect(() => {
    if (
      perQuestionTotalSec === null ||
      !currentQuestionId ||
      isFinishing ||
      hasAutoSubmitted ||
      hardDeadlineReached
    ) {
      return;
    }

    const interval = setInterval(() => {
      setQuestionSecondsMap((prev) => {
        const current = prev[currentQuestionId] ?? perQuestionTotalSec;
        if (current <= 0) return prev;
        return { ...prev, [currentQuestionId]: current - 1 };
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [
    currentQuestionId,
    hardDeadlineReached,
    hasAutoSubmitted,
    isFinishing,
    perQuestionTotalSec,
  ]);

  useEffect(() => {
    if (
      perQuestionTotalSec === null ||
      currentQuestionSeconds !== 0 ||
      isFinishing ||
      hasAutoSubmitted ||
      hardDeadlineReached
    ) {
      return;
    }

    const nextForwardIdx = questions.findIndex(
      (q, idx) =>
        idx > currentIndex &&
        (questionSecondsMap[q.questionId] ?? perQuestionTotalSec) > 0,
    );
    const nextAnyIdx =
      nextForwardIdx !== -1
        ? nextForwardIdx
        : questions.findIndex(
            (q) =>
              (questionSecondsMap[q.questionId] ?? perQuestionTotalSec) > 0,
          );

    if (nextAnyIdx !== -1) {
      toast.info(
        `Time's up for Question ${currentIndex + 1}. Moving to Question ${nextAnyIdx + 1}.`,
      );
      setCurrentIndex(nextAnyIdx);
    } else {
      setHasAutoSubmitted(true);
      void submitExam(true);
    }
  }, [
    currentIndex,
    currentQuestionSeconds,
    hardDeadlineReached,
    hasAutoSubmitted,
    isFinishing,
    perQuestionTotalSec,
    questionSecondsMap,
    questions,
    submitExam,
  ]);

  if (!currentQuestion) return null;

  const selectedOptions = answers[currentQuestion.questionId] ?? [];
  const isMulti = currentQuestion.questionType === "multi";
  const isMarked = Boolean(markedMap[currentQuestion.questionId]);

  const answeredCount = questions.filter(
    (q) => (answers[q.questionId]?.length ?? 0) > 0,
  ).length;
  const markedCount = questions.filter((q) => markedMap[q.questionId]).length;
  const activeMarkedCount = questions.filter((q) => {
    if (!markedMap[q.questionId]) return false;
    if (perQuestionTotalSec === null) return true;
    return (questionSecondsMap[q.questionId] ?? perQuestionTotalSec) > 0;
  }).length;

  const persistAnswer = async (
    questionId: string,
    nextOptions: McqOptionKey[],
    nextMarked?: boolean,
  ) => {
    setSaveState("saving");
    const res = await saveMcqAnswer({
      attemptId,
      questionId,
      selectedOptions: nextOptions,
      markedForReview: nextMarked,
    });
    if (!res.success) {
      toast.error(res.error || "Failed to save response");
    }
    setSaveState("saved");
  };

  const handleSelectOption = (canonicalKey: McqOptionKey | null) => {
    if (isInteractionLocked) return;
    const qId = currentQuestion.questionId;
    const prevSelected = answers[qId] ?? [];
    let nextSelected: McqOptionKey[];

    if (canonicalKey === null) {
      nextSelected = [];
    } else if (isMulti) {
      nextSelected = prevSelected.includes(canonicalKey)
        ? prevSelected.filter((k) => k !== canonicalKey)
        : sortMcqOptions([...prevSelected, canonicalKey]);
    } else {
      nextSelected = [canonicalKey];
    }

    setAnswers((prev) => ({ ...prev, [qId]: nextSelected }));
    void persistAnswer(qId, nextSelected);
  };

  const handleToggleMark = () => {
    if (isInteractionLocked) return;
    const qId = currentQuestion.questionId;
    const nextMarked = !isMarked;
    setMarkedMap((prev) => ({ ...prev, [qId]: nextMarked }));
    void persistAnswer(qId, answers[qId] ?? [], nextMarked);
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background">
      {/* Top Bar */}
      <header className="relative flex w-full items-center justify-between border-b bg-card px-4 py-2.5 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="text-sm sm:text-base font-semibold truncate">
            {examTitle}
          </h1>
          <Badge
            variant="outline"
            className="hidden md:inline-flex gap-1 text-xs"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            Fullscreen Proctored
          </Badge>
          <Badge variant="secondary" className="text-xs gap-1">
            {saveState === "saving" ? (
              <>
                <Loader2 className="h-3 w-3 animate-spin" />
                Saving...
              </>
            ) : (
              <>
                <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                Auto-saved
              </>
            )}
          </Badge>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {currentQuestionSeconds !== null && (
            <div
              className={cn(
                "flex items-center gap-1.5 rounded-md border bg-muted/50 px-2.5 py-1.5 font-mono text-xs sm:text-sm font-semibold",
                currentQuestionSeconds <= 15 &&
                  "text-destructive border-destructive/50 bg-destructive/10",
              )}
              title="Remaining time for current question"
            >
              <Clock className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="text-[11px] font-sans font-medium text-muted-foreground hidden sm:inline">
                Q{currentIndex + 1}:
              </span>
              <span>{formatQuestionCountdown(currentQuestionSeconds)}</span>
            </div>
          )}

          <div
            className={cn(
              "flex items-center gap-2 rounded-md border bg-muted/50 px-3 py-1.5 font-mono text-sm font-semibold",
              hardDeadlineReached && "text-destructive border-destructive/50",
            )}
          >
            <Clock className="h-4 w-4 text-muted-foreground" />
            <span>{timeLeft}</span>
          </div>

          <Button
            variant="destructive"
            size="sm"
            className="gap-1.5"
            onClick={() => setShowSubmitDialog(true)}
            disabled={isFinishing}
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">
              {isFinishing ? "Submitting..." : "Submit Exam"}
            </span>
          </Button>

          <div className="hidden lg:flex items-center gap-2 border-l pl-3">
            <div className="text-right">
              <p className="text-xs font-medium leading-none">{user.name}</p>
              <p className="text-[11px] text-muted-foreground">Student</p>
            </div>
            <Avatar className="h-7 w-7">
              <AvatarImage src={user.image ?? undefined} alt={user.name} />
              <AvatarFallback>{user.name.charAt(0)}</AvatarFallback>
            </Avatar>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
        {/* Question & Options Panel */}
        <div className="lg:col-span-9 flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b">
              <div className="flex items-center gap-2.5">
                <span className="text-base font-bold">
                  Question {currentIndex + 1} of {questions.length}
                </span>
                <Badge variant="outline" className="text-xs">
                  {marksPerQuestion} Mark{marksPerQuestion === 1 ? "" : "s"} •
                  No Negative Marking
                </Badge>
                {isMulti && (
                  <Badge variant="secondary" className="text-xs">
                    Multiple Correct • Select all that apply
                  </Badge>
                )}
                {isCurrentExpired && (
                  <Badge variant="destructive" className="text-xs">
                    Time Expired (Locked)
                  </Badge>
                )}
              </div>
              <Button
                type="button"
                size="sm"
                variant={isMarked ? "default" : "outline"}
                className={cn(
                  "gap-1.5 text-xs",
                  isMarked &&
                    "bg-amber-500 hover:bg-amber-600 text-black border-transparent",
                )}
                disabled={isInteractionLocked}
                onClick={handleToggleMark}
              >
                <Bookmark className="h-3.5 w-3.5" />
                {isMarked ? "Marked for Review" : "Mark for Review"}
              </Button>
            </div>

            {/* Question Prompt */}
            <div className="rounded-xl border bg-card p-4 sm:p-5">
              <McqMarkdown content={currentQuestion.questionText} />
            </div>

            {/* Options A-D */}
            <div className="space-y-2.5">
              {currentQuestion.options.map((opt) => {
                const isSelected = selectedOptions.includes(opt.canonicalKey);
                return (
                  <button
                    key={opt.canonicalKey}
                    type="button"
                    disabled={isInteractionLocked}
                    onClick={() => handleSelectOption(opt.canonicalKey)}
                    className={cn(
                      "w-full text-left rounded-xl border p-3.5 sm:p-4 flex items-start gap-3.5 transition-all",
                      isInteractionLocked
                        ? "opacity-60 cursor-not-allowed"
                        : "cursor-pointer",
                      isSelected
                        ? "border-primary bg-primary/10 ring-1 ring-primary"
                        : "bg-card hover:bg-muted/40 border-border",
                    )}
                  >
                    <span
                      className={cn(
                        "flex h-7 w-7 shrink-0 items-center justify-center border font-mono text-xs font-bold mt-0.5",
                        isMulti ? "rounded-md" : "rounded-full",
                        isSelected
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-background text-muted-foreground",
                      )}
                    >
                      {opt.displayLabel}
                    </span>
                    <div className="flex-1 min-w-0 text-sm">
                      <McqMarkdown content={opt.text} />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bottom Navigation Bar */}
          <div className="border-t bg-card px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={currentIndex === 0}
              onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
              className="gap-1"
            >
              <ChevronLeft className="h-4 w-4" />
              Previous
            </Button>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={selectedOptions.length === 0 || isInteractionLocked}
                onClick={() => handleSelectOption(null)}
              >
                Clear Response
              </Button>

              {currentIndex < questions.length - 1 ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() =>
                    setCurrentIndex((i) =>
                      Math.min(questions.length - 1, i + 1),
                    )
                  }
                  className="gap-1"
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={isFinishing}
                  onClick={() => setShowSubmitDialog(true)}
                >
                  Review &amp; Submit
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Question Palette Sidebar */}
        <aside className="lg:col-span-3 border-t lg:border-t-0 lg:border-l bg-muted/20 p-4 flex flex-col gap-4 overflow-y-auto">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Question Palette
            </h2>
            <span className="text-xs text-muted-foreground">
              {answeredCount}/{questions.length} answered
            </span>
          </div>

          <div className="grid grid-cols-5 sm:grid-cols-8 lg:grid-cols-5 gap-2">
            {questions.map((q, idx) => {
              const isCurrent = idx === currentIndex;
              const isAns = (answers[q.questionId]?.length ?? 0) > 0;
              const isRev = Boolean(markedMap[q.questionId]);
              const isExpired =
                perQuestionTotalSec !== null &&
                (questionSecondsMap[q.questionId] ?? perQuestionTotalSec) === 0;

              return (
                <button
                  key={q.questionId}
                  type="button"
                  onClick={() => setCurrentIndex(idx)}
                  className={cn(
                    "h-9 rounded-md font-mono text-xs font-semibold transition-all cursor-pointer border",
                    isCurrent && "ring-2 ring-primary ring-offset-1",
                    isExpired && "opacity-65",
                    isRev
                      ? "bg-amber-500 text-black border-amber-500"
                      : isAns
                        ? "bg-emerald-600 text-white border-emerald-600"
                        : isCurrent
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-background hover:bg-muted border-border text-foreground",
                  )}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-3 border-t text-xs text-muted-foreground">
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded bg-emerald-600 inline-block" />
              Answered ({answeredCount})
            </div>
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded bg-amber-500 inline-block" />
              Review ({markedCount})
            </div>
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded bg-primary inline-block" />
              Current
            </div>
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded border bg-background inline-block" />
              Unanswered ({questions.length - answeredCount})
            </div>
          </div>
        </aside>
      </div>

      {/* Submit Confirmation */}
      <AlertDialog open={showSubmitDialog} onOpenChange={setShowSubmitDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Submit MCQ Examination?</AlertDialogTitle>
            <AlertDialogDescription>
              You have answered{" "}
              <strong>
                {answeredCount} of {questions.length}
              </strong>{" "}
              questions ({questions.length - answeredCount} unanswered). Once
              submitted, you cannot change your answers.
            </AlertDialogDescription>
            {activeMarkedCount > 0 && (
              <div className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-300">
                {activeMarkedCount === 1
                  ? "1 question is marked for review later and still has time remaining."
                  : `${activeMarkedCount} questions are marked for review later and still have time remaining.`}
              </div>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continue Exam</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setShowSubmitDialog(false);
                void submitExam(false);
              }}
            >
              Confirm Submit
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {isShieldItRequired && isInstalled === false && (
        <div className="fixed inset-0 z-[999999] flex flex-col items-center justify-center bg-background/95 backdrop-blur-md p-6 text-center animate-in fade-in duration-200">
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-destructive/10 text-destructive mb-6 ring-8 ring-destructive/20 animate-pulse">
            <ShieldAlert className="h-10 w-10" />
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-destructive">
            Security Violation: ShieldIt Proctor Disabled
          </h2>
          <p className="mt-2 max-w-md text-sm text-muted-foreground leading-relaxed">
            The <strong>ShieldIt</strong> proctoring extension was turned off,
            disabled, or removed from your browser during an active examination.
          </p>
          <div className="mt-6 rounded-lg border border-destructive/30 bg-destructive/5 p-4 max-w-lg text-left text-xs space-y-2">
            <p className="font-semibold text-destructive flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4" /> Academic Integrity Notice
            </p>
            <p className="text-muted-foreground">
              Turning off proctoring extensions mid-exam is recorded as an
              academic integrity violation. The examination environment has been
              frozen until ShieldIt is re-enabled.
            </p>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Button
              variant="default"
              disabled={isCheckingExtension}
              className="bg-destructive hover:bg-destructive/90 text-white gap-2 shadow-sm font-medium"
              onClick={handleManualRecheck}
            >
              <RotateCw
                className={`h-4 w-4 ${isCheckingExtension ? "animate-spin" : ""}`}
              />
              {isCheckingExtension
                ? "Checking Status..."
                : "Re-check Extension Status"}
            </Button>

            <Button
              type="button"
              variant="outline"
              className="gap-2 border-destructive/30 hover:bg-destructive/10 text-foreground font-medium"
              onClick={handleCopyExtensionsUrl}
            >
              {copiedExtensionsUrl ? (
                <Check className="h-4 w-4 text-green-500" />
              ) : (
                <Copy className="h-4 w-4 text-muted-foreground" />
              )}
              {copiedExtensionsUrl
                ? "Copied chrome://extensions"
                : "Copy chrome://extensions"}
            </Button>
          </div>
          <div className="mt-4 space-y-1.5 text-xs text-muted-foreground">
            <p>
              Open a new tab to{" "}
              <code className="bg-muted px-1.5 py-0.5 rounded font-mono select-all">
                chrome://extensions
              </code>{" "}
              and toggle <strong>ShieldIt</strong> back ON.
            </p>
            <p className="text-emerald-500 font-medium">
              ⚡ Auto-resumes immediately once ShieldIt is enabled — no page
              reload required.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
