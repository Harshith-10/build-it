"use client";

import { Loader2, LogOut } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { resetAllSessions } from "@/actions/sessions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

export function ResetAllSessionsButton() {
  const [open, setOpen] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  const handleConfirm = async () => {
    if (isResetting) return;
    setIsResetting(true);
    try {
      const res = await resetAllSessions();
      if (res.success) {
        const count = res.clearedCount ?? 0;
        toast.success(
          count > 0
            ? `Reset ${count} active session${count === 1 ? "" : "s"}`
            : "No other active sessions found",
        );
        window.dispatchEvent(
          new CustomEvent("entity-table-refresh", { detail: "User" }),
        );
        setOpen(false);
      } else {
        toast.error(res.error || "Failed to reset all sessions");
      }
    } catch {
      toast.error("Failed to reset all sessions");
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!isResetting) {
          setOpen(nextOpen);
        }
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="text-destructive border-destructive/40 hover:bg-destructive/10 hover:text-destructive gap-2"
        >
          <LogOut className="h-4 w-4" />
          Reset All Sessions
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Reset All Active Sessions?</AlertDialogTitle>
          <AlertDialogDescription>
            This will log out all other active users across the platform so they
            can sign in fresh. Your current admin session will stay signed in,
            and any in-progress exam attempts or saved submissions will not be
            lost.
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
            Reset All Sessions
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
