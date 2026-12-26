"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { recordMcqMalpractice } from "@/actions/student/mcq";
import { stopShieldItLockdown } from "@/lib/shieldit/shieldit-client";

export type McqViolationType =
  | "attempted_copy_paste"
  | "tab_switch"
  | "window_blur"
  | "exited_fullscreen"
  | "right_click"
  | "extension_disabled";

const DEBOUNCE_MS = 1000;

export function useMcqSecurity({ attemptId }: { attemptId: string }) {
  const router = useRouter();
  const [warnings, setWarnings] = useState(0);
  const [violationState, setViolationState] = useState<
    "idle" | "warning" | "severe_blocking"
  >("idle");
  const [violationType, setViolationType] = useState<McqViolationType | null>(
    null,
  );
  const lastViolationTime = useRef(0);
  const isSubmittingRef = useRef(false);

  const reportViolation = useCallback(
    async (type: McqViolationType, isSevere: boolean, details?: string) => {
      if (isSubmittingRef.current) return;
      const now = Date.now();
      if (now - lastViolationTime.current < DEBOUNCE_MS) return;
      lastViolationTime.current = now;

      if (isSevere) {
        setWarnings((prev) => prev + 1);
        setViolationState("severe_blocking");
        setViolationType(type);
      } else {
        setViolationState("warning");
        if (type === "right_click") {
          toast.warning("Right Click Disabled", {
            description: "Context menus are disabled during the exam.",
          });
        } else if (type === "attempted_copy_paste") {
          toast.warning("Copy/Paste Disabled", {
            description: "Clipboard actions are not allowed during the exam.",
          });
        }
      }

      try {
        const res = await recordMcqMalpractice({
          attemptId,
          type,
          details,
          isSevere,
        });
        if (res.terminated && res.redirectPath && !isSubmittingRef.current) {
          await stopShieldItLockdown().catch(() => {});
          toast.error("MALPRACTICE LIMIT EXCEEDED", {
            description: "Exam terminated. Score set to 0.",
            duration: 5000,
          });
          router.replace(res.redirectPath);
        }
      } catch (err) {
        console.error("[useMcqSecurity]", err);
      }
    },
    [attemptId, router],
  );

  const requestFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
      setViolationState("idle");
      setViolationType(null);
    } catch {
      toast.error("Fullscreen is required to continue the exam.");
    }
  }, []);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) {
        reportViolation("tab_switch", true, "Switched browser tab");
      }
    };

    const handleBlur = () => {
      reportViolation("window_blur", true, "Window lost focus");
    };

    const handleFullscreenChange = () => {
      if (!document.fullscreenElement) {
        reportViolation("exited_fullscreen", true, "Exited fullscreen mode");
      } else {
        setViolationState((prev) =>
          prev === "severe_blocking" ? "idle" : prev,
        );
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      reportViolation("right_click", false);
    };

    const handleCopyPaste = (e: ClipboardEvent) => {
      e.preventDefault();
      reportViolation("attempted_copy_paste", false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        ["c", "v", "x", "a", "p", "u"].includes(e.key.toLowerCase())
      ) {
        e.preventDefault();
        reportViolation("attempted_copy_paste", false);
      }
      if (e.key === "F12") {
        e.preventDefault();
      }
    };

    const handleSubmitting = () => {
      isSubmittingRef.current = true;
      setViolationState("idle");
      setViolationType(null);
    };

    const handleShieldItViolation = (
      e: CustomEvent<{ type?: string; message?: string }>,
    ) => {
      const vType = e.detail?.type;
      if (vType === "EXTENSION_DISABLED") {
        reportViolation(
          "extension_disabled",
          true,
          e.detail?.message ||
            "ShieldIt Proctor extension was disabled or turned off.",
        );
        return;
      }
      if (
        vType === "TAB_SWITCH" ||
        vType === "WINDOW_BLUR" ||
        vType === "BLOCKED_KEY_PRESS" ||
        vType === "UNAUTHORIZED_EXTENSION_ENABLED"
      ) {
        reportViolation(
          vType === "WINDOW_BLUR" ? "window_blur" : "tab_switch",
          true,
          e.detail?.message ||
            "Focus lost or navigation away detected by ShieldIt",
        );
      }
    };

    const handleShieldItMessage = (event: MessageEvent) => {
      if (!event.data || event.data.target !== "SHIELDIT_WEB_APP") {
        return;
      }

      if (
        event.data.error === "EXTENSION_DISABLED" ||
        event.data.installed === false
      ) {
        reportViolation(
          "extension_disabled",
          true,
          "ShieldIt Proctor extension was disabled or turned off.",
        );
        return;
      }

      if (event.data.type === "SHIELDIT_VIOLATION") {
        const v = event.data.violation;
        const vType = v?.type;
        if (vType === "EXTENSION_DISABLED") {
          reportViolation(
            "extension_disabled",
            true,
            v?.message ||
              "ShieldIt Proctor extension was disabled or turned off.",
          );
          return;
        }
        if (
          vType === "TAB_SWITCH" ||
          vType === "WINDOW_BLUR" ||
          vType === "BLOCKED_KEY_PRESS" ||
          vType === "UNAUTHORIZED_EXTENSION_ENABLED"
        ) {
          reportViolation(
            vType === "WINDOW_BLUR" ? "window_blur" : "tab_switch",
            true,
            v?.message ||
              "Focus lost or navigation away detected by ShieldIt",
          );
        }
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("blur", handleBlur);
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("contextmenu", handleContextMenu);
    document.addEventListener("copy", handleCopyPaste);
    document.addEventListener("paste", handleCopyPaste);
    document.addEventListener("cut", handleCopyPaste);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("mcq-submitting", handleSubmitting);
    window.addEventListener("message", handleShieldItMessage);
    window.addEventListener(
      "shieldit:violation" as unknown as keyof WindowEventMap,
      handleShieldItViolation as EventListener,
    );

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("blur", handleBlur);
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("contextmenu", handleContextMenu);
      document.removeEventListener("copy", handleCopyPaste);
      document.removeEventListener("paste", handleCopyPaste);
      document.removeEventListener("cut", handleCopyPaste);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mcq-submitting", handleSubmitting);
      window.removeEventListener("message", handleShieldItMessage);
      window.removeEventListener(
        "shieldit:violation" as unknown as keyof WindowEventMap,
        handleShieldItViolation as EventListener,
      );
    };
  }, [reportViolation]);

  return {
    warnings,
    violationState,
    violationType,
    requestFullscreen,
  };
}
