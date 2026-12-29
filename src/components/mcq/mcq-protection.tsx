"use client";

import { AlertTriangle, Lock } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMcqSecurity } from "@/hooks/use-mcq-security";

export function McqProtection({ attemptId }: { attemptId: string }) {
  const { violationState, violationType, requestFullscreen } = useMcqSecurity({
    attemptId,
  });
  const isBlocking =
    violationState === "severe_blocking" &&
    violationType !== "extension_disabled";

  return (
    <AlertDialog open={isBlocking}>
      <AlertDialogContent className="max-w-md">
        <AlertDialogHeader>
          <div className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-6 w-6" />
            <AlertDialogTitle>Action Required</AlertDialogTitle>
          </div>
          <AlertDialogDescription className="space-y-3 pt-2">
            <div className="font-semibold text-foreground">
              Security Violation Detected
            </div>
            <div>
              You must remain in fullscreen mode and keep the exam window
              focused at all times.
            </div>
            <div className="text-xs text-muted-foreground bg-muted p-3 rounded-md border">
              <Lock className="h-3 w-3 inline mr-1 mb-0.5" />
              This incident has been recorded. 3 severe violations will
              automatically terminate your exam with a score of 0.
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction onClick={requestFullscreen} className="w-full">
            Return to Exam
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
