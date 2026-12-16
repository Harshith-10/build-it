"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { resetUserSession } from "@/actions/sessions";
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

export interface ResetSessionTarget {
  userId: string;
  label: string;
}

interface ConfirmResetSessionDialogProps {
  target: ResetSessionTarget | null;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (userId: string) => void;
}

/**
 * Shared confirmation dialog before revoking a user's active login sessions.
 */
export function ConfirmResetSessionDialog({
  target,
  onOpenChange,
  onSuccess,
}: ConfirmResetSessionDialogProps) {
  const [isResetting, setIsResetting] = useState(false);

  const handleConfirm = async () => {
    if (!target || isResetting) return;
    setIsResetting(true);
    try {
      const res = await resetUserSession(target.userId);
      if (res.success) {
        toast.success(
          res.clearedCount && res.clearedCount > 0
            ? `Reset login session for ${target.label}`
            : `${target.label} had no active session`,
        );
        onSuccess?.(target.userId);
        onOpenChange(false);
      } else {
        toast.error(res.error || "Failed to reset login session");
      }
    } catch {
      toast.error("Failed to reset login session");
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <AlertDialog
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!isResetting) {
          onOpenChange(open);
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Reset Login Session?</AlertDialogTitle>
          <AlertDialogDescription>
            This will log{" "}
            <span className="font-semibold text-foreground">
              {target?.label}
            </span>{" "}
            out of their current device so they can sign in again on another PC.
            Any in-progress exam attempt or saved submissions will not be lost.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isResetting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={isResetting}
            className="bg-destructive text-white hover:bg-destructive/90"
            onClick={(e) => {
              e.preventDefault();
              void handleConfirm();
            }}
          >
            {isResetting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Reset Session
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
