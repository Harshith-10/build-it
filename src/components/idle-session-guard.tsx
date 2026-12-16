"use client";

import { useCallback, useEffect, useRef } from "react";
import { authClient } from "@/lib/auth-client";

const IDLE_TIMEOUT_MS = 20 * 60 * 1000;
const ACTIVITY_THROTTLE_MS = 1000;
const STORAGE_KEY = "buildit_last_activity_at";

const ACTIVITY_EVENTS = [
  "mousemove",
  "mousedown",
  "keydown",
  "scroll",
  "touchstart",
  "pointerdown",
] as const;

/**
 * Tracks user activity across same-origin tabs and immediately signs out
 * and redirects to /auth/sign-in after 20 minutes of inactivity.
 */
export function IdleSessionGuard() {
  const lastActivityRef = useRef<number>(Date.now());
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const signingOutRef = useRef<boolean>(false);

  const performIdleLogout = useCallback(async () => {
    if (signingOutRef.current) return;
    signingOutRef.current = true;

    try {
      await authClient.signOut();
    } catch {
      // Proceed to sign-in even if the session was already invalidated on the server
    } finally {
      window.location.assign("/auth/sign-in?reason=idle");
    }
  }, []);

  const scheduleCheck = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    const elapsed = Date.now() - lastActivityRef.current;
    const remaining = IDLE_TIMEOUT_MS - elapsed;

    if (remaining <= 0) {
      void performIdleLogout();
      return;
    }

    timeoutRef.current = setTimeout(() => {
      // Re-check against shared tab timestamp before logging out
      try {
        const stored = Number(localStorage.getItem(STORAGE_KEY) || "0");
        if (stored > lastActivityRef.current) {
          lastActivityRef.current = stored;
        }
      } catch {
        // Ignore storage access errors
      }

      if (Date.now() - lastActivityRef.current >= IDLE_TIMEOUT_MS) {
        void performIdleLogout();
      } else {
        scheduleCheck();
      }
    }, remaining);
  }, [performIdleLogout]);

  useEffect(() => {
    const now = Date.now();
    lastActivityRef.current = now;
    try {
      localStorage.setItem(STORAGE_KEY, String(now));
    } catch {
      // Ignore storage access errors
    }

    const recordActivity = () => {
      if (signingOutRef.current) return;
      const current = Date.now();
      if (current - lastActivityRef.current < ACTIVITY_THROTTLE_MS) {
        return;
      }
      lastActivityRef.current = current;
      try {
        localStorage.setItem(STORAGE_KEY, String(current));
      } catch {
        // Ignore storage access errors
      }
      scheduleCheck();
    };

    const handleVisibilityOrFocus = () => {
      if (signingOutRef.current) return;
      try {
        const stored = Number(localStorage.getItem(STORAGE_KEY) || "0");
        if (stored > lastActivityRef.current) {
          lastActivityRef.current = stored;
        }
      } catch {
        // Ignore storage access errors
      }
      scheduleCheck();
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY || !event.newValue) return;
      const updated = Number(event.newValue);
      if (Number.isFinite(updated) && updated > lastActivityRef.current) {
        lastActivityRef.current = updated;
        scheduleCheck();
      }
    };

    for (const eventName of ACTIVITY_EVENTS) {
      window.addEventListener(eventName, recordActivity, { passive: true });
    }
    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("storage", handleStorage);

    scheduleCheck();

    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      for (const eventName of ACTIVITY_EVENTS) {
        window.removeEventListener(eventName, recordActivity);
      }
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("storage", handleStorage);
    };
  }, [scheduleCheck]);

  return null;
}
