"use client";

import {
  AlertTriangle,
  Clock,
  ExternalLink,
  ListChecks,
  Monitor,
  RotateCw,
  Shield,
  ShieldCheck,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  getShieldItMcqChallenge,
  initializeMcqAttempt,
} from "@/actions/student/mcq";
import {
  requestShieldItSignature,
  SHIELDIT_CHROME_STORE_URL,
  startShieldItLockdown,
  stopShieldItLockdown,
  useShieldIt,
} from "@/lib/shieldit/shieldit-client";
import type { ShieldItSignaturePayload } from "@/lib/shieldit/shieldit-verifier";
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
    requireShieldIt?: boolean;
  };
  isResume: boolean;
}) {
  const router = useRouter();
  const [showRulesDialog, setShowRulesDialog] = useState(!isResume);
  const [acknowledged, setAcknowledged] = useState(isResume);
  const [isLoading, setIsLoading] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);

  const isMasterEnabled = process.env.NEXT_PUBLIC_ENABLE_SHIELDIT !== "false";
  const isShieldItRequired = isMasterEnabled && (exam.requireShieldIt ?? true);
  const { isInstalled, displayCount, extensionVersion, checkStatus } =
    useShieldIt(exam.id);

  const handleStart = async () => {
    if (!acknowledged) return;

    if (isShieldItRequired && isInstalled === false) {
      toast.error(
        "ShieldIt Proctor Extension is required. Please install or enable it first.",
      );
      return;
    }

    if (isShieldItRequired && displayCount > 1) {
      toast.error(
        `Dual displays are not allowed (Detected ${displayCount} monitors). Please disconnect secondary monitors first.`,
      );
      return;
    }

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
      let shielditPayload: ShieldItSignaturePayload | null = null;
      if (isShieldItRequired) {
        const lockdownRes = await startShieldItLockdown(exam.id, {
          allowMultipleDisplays: false,
        });
        if (!lockdownRes.success) {
          throw new Error(
            lockdownRes.error ||
              lockdownRes.message ||
              "Failed to initialize ShieldIt security environment",
          );
        }

        try {
          const challengeRes = await getShieldItMcqChallenge(exam.id);
          if (
            challengeRes.success &&
            challengeRes.userId &&
            challengeRes.nonce
          ) {
            const sigRes = await requestShieldItSignature(
              challengeRes.userId,
              exam.id,
              {
                nonce: challengeRes.nonce,
                timestamp: challengeRes.timestamp,
              },
            );
            if (
              sigRes.success &&
              sigRes.signature &&
              sigRes.nonce &&
              sigRes.timestamp &&
              sigRes.extensionId
            ) {
              shielditPayload = {
                extensionId: sigRes.extensionId,
                version: sigRes.version || "1.0.4",
                nonce: sigRes.nonce,
                timestamp: sigRes.timestamp,
                signature: sigRes.signature,
              };
            }
          }
        } catch (handshakeErr) {
          console.warn(
            "ShieldIt cryptographic handshake skipped/deferred:",
            handshakeErr,
          );
        }
      }

      const res = await initializeMcqAttempt(exam.id, shielditPayload);
      if (res.alreadyCompleted && res.redirectPath) {
        if (isShieldItRequired) {
          await stopShieldItLockdown(exam.id).catch(() => {});
        }
        await document.exitFullscreen().catch(() => {});
        router.push(res.redirectPath);
        return;
      }
      if (res.success && res.attemptId) {
        toast.success(isResume ? "Resuming MCQ exam..." : "MCQ exam started.");
        router.push(`/mcq/${exam.id}/session`);
      } else {
        if (isShieldItRequired) {
          await stopShieldItLockdown(exam.id).catch(() => {});
        }
        await document.exitFullscreen().catch(() => {});
        toast.error(res.error || "Failed to start MCQ exam.");
      }
    } catch (err) {
      console.error(err);
      if (isShieldItRequired) {
        await stopShieldItLockdown(exam.id).catch(() => {});
      }
      await document.exitFullscreen().catch(() => {});
      toast.error(
        err instanceof Error ? err.message : "An unexpected error occurred.",
      );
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

          {/* ShieldIt Extension Status Check */}
          {isShieldItRequired && isInstalled === false && (
            <Alert className="border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200">
              <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              <div className="flex-1">
                <AlertTitle className="text-sm font-semibold">
                  ShieldIt Proctor Extension Required
                </AlertTitle>
                <AlertDescription className="mt-1 text-xs text-muted-foreground leading-relaxed">
                  This examination requires the official{" "}
                  <strong>ShieldIt</strong> proctor extension from the Chrome Web
                  Store to enforce browser lockdown and ensure fair testing.
                </AlertDescription>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    className="gap-1.5 bg-blue-600 hover:bg-blue-700 text-white font-medium shadow-sm"
                    asChild
                  >
                    <a
                      href={SHIELDIT_CHROME_STORE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Install from Chrome Web Store
                    </a>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1.5 border-amber-500/30"
                    onClick={() => setShowInstallModal(true)}
                  >
                    <Shield className="h-3.5 w-3.5" />
                    Installation Guide
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => checkStatus()}
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    Verify Extension
                  </Button>
                </div>
              </div>
            </Alert>
          )}

          {isShieldItRequired && isInstalled === true && (
            <div className="flex items-center gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-800 dark:text-emerald-300">
              <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div className="text-xs">
                <span className="font-semibold">ShieldIt Proctor Verified</span>
                <span className="ml-2 opacity-80">
                  (v{extensionVersion || "1.0.4"} active)
                </span>
                <p className="text-muted-foreground mt-0.5">
                  Your browser environment is protected and ready for
                  examination.
                </p>
              </div>
            </div>
          )}

          {isShieldItRequired && displayCount > 1 && (
            <Alert variant="destructive">
              <Monitor className="h-4 w-4" />
              <AlertTitle>Dual Displays Prohibited</AlertTitle>
              <AlertDescription className="text-xs">
                Detected {displayCount} connected monitors. Secondary displays
                are not allowed. Please disconnect external displays to
                continue.
              </AlertDescription>
            </Alert>
          )}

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
            disabled={
              !acknowledged ||
              isLoading ||
              (isShieldItRequired && isInstalled === false) ||
              (isShieldItRequired && displayCount > 1)
            }
            onClick={handleStart}
          >
            {isLoading
              ? "Preparing Exam..."
              : isShieldItRequired && isInstalled === false
                ? "Install ShieldIt Extension to Start"
                : isShieldItRequired && displayCount > 1
                  ? "Disconnect Secondary Display to Start"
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

      <Dialog open={showInstallModal} onOpenChange={setShowInstallModal}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-xl">
              <ShieldCheck className="h-6 w-6 text-blue-600 dark:text-blue-400" />
              Install ShieldIt Proctor Extension
            </DialogTitle>
            <DialogDescription>
              ShieldIt is the official academic integrity extension for BuildIt
              examinations at IARE.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 py-2 text-sm">
            <div className="rounded-lg border p-3.5 flex items-start gap-3 bg-muted/40">
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white font-bold text-xs">
                1
              </div>
              <div className="flex-1">
                <p className="font-semibold text-foreground">
                  Open Chrome Web Store
                </p>
                <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                  Click the button below to visit the official ShieldIt listing
                  on the Google Chrome Web Store.
                </p>
                <Button
                  size="sm"
                  className="mt-2.5 gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                  asChild
                >
                  <a
                    href={SHIELDIT_CHROME_STORE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open Chrome Web Store Page
                  </a>
                </Button>
              </div>
            </div>

            <div className="rounded-lg border p-3.5 flex items-start gap-3 bg-muted/40">
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white font-bold text-xs">
                2
              </div>
              <div className="flex-1">
                <p className="font-semibold text-foreground">
                  Click &quot;Add to Chrome&quot;
                </p>
                <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                  On the Chrome Web Store page, click the blue{" "}
                  <strong>&quot;Add to Chrome&quot;</strong> button, then click{" "}
                  <strong>&quot;Add extension&quot;</strong> in the browser
                  confirmation prompt.
                </p>
              </div>
            </div>

            <div className="rounded-lg border p-3.5 flex items-start gap-3 bg-muted/40">
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white font-bold text-xs">
                3
              </div>
              <div className="flex-1">
                <p className="font-semibold text-foreground">
                  Return &amp; Start Exam
                </p>
                <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                  Switch back to this tab. BuildIt will automatically detect
                  ShieldIt. You can also click{" "}
                  <strong>&quot;Verify Extension&quot;</strong> below to confirm
                  immediately.
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 text-xs text-blue-950 dark:text-blue-200">
              <p className="font-semibold flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                Official Verified Extension ID
              </p>
              <p className="mt-1 font-mono text-[11px] opacity-90 break-all select-all">
                opjkppmncihahojoofiohhhlhdjpikfg
              </p>
            </div>
          </div>

          <DialogFooter className="flex-row gap-2 sm:justify-between">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => {
                checkStatus();
              }}
            >
              <RotateCw className="h-3.5 w-3.5" />
              Verify Extension
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                checkStatus();
                setShowInstallModal(false);
              }}
            >
              Done &amp; Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
