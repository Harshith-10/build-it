"use client";

import { useCallback, useEffect, useRef } from "react";
import { authClient } from "@/lib/auth-client";

const IDLE_TIMEOUT_MS = 20 * 60 * 1000;
const ACTIVITY_THROTTLE_MS = 1000;
const SERVER_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
export const IDLE_ACTIVITY_STORAGE_KEY = "buildit_last_activity_at";

const ACTIVITY_EVENTS = [
  "mousemove",
  "mousedown",
  "keydown",
  "scroll",
  "touchstart",
  "pointerdown",
] as const;

function readStoredActivity(): number | null {
  try {
    const raw = localStorage.getItem(IDLE_ACTIVITY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredActivity(timestamp: number): void {
  try {
    localStorage.setItem(IDLE_ACTIVITY_STORAGE_KEY, String(timestamp));
  } catch {
    // Ignore storage access errors
  }
}

export function clearIdleActivityStorage(): void {
  try {
    localStorage.removeItem(IDLE_ACTIVITY_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

/**
 * Tracks user activity across same-origin tabs, periodically keeps the server
 * session alive while the user is actively interacting, and immediately signs
 * out + redirects to /auth/sign-in after 20 minutes of inactivity.
 */
export function IdleSessionGuard() {
  const lastActivityRef = useRef<number>(Date.now());
  const lastServerRefreshRef = useRef<number>(Date.now());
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

  const syncServerSessionIfNeeded = useCallback(async (now: number) => {
    if (
      signingOutRef.current ||
      now - lastServerRefreshRef.current < SERVER_REFRESH_INTERVAL_MS
    ) {
      return;
    }

    lastServerRefreshRef.current = now;

    try {
      const res = await authClient.getSession();
      if (!res.error && !res.data && !signingOutRef.current) {
        signingOutRef.current = true;
        window.location.assign("/auth/sign-in");
      }
    } catch {
      // Ignore transient network errors; server actions still enforce auth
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
      const stored = readStoredActivity();
      if (stored && stored > lastActivityRef.current) {
        lastActivityRef.current = stored;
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
    const stored = readStoredActivity();

    if (stored !== null) {
      if (now - stored >= IDLE_TIMEOUT_MS) {
        void performIdleLogout();
        return;
      }
      lastActivityRef.current = stored;
    } else {
      lastActivityRef.current = now;
      writeStoredActivity(now);
    }

    const recordActivity = () => {
      if (signingOutRef.current) return;
      const current = Date.now();
      if (current - lastActivityRef.current < ACTIVITY_THROTTLE_MS) {
        return;
      }
      lastActivityRef.current = current;
      writeStoredActivity(current);
      scheduleCheck();
      void syncServerSessionIfNeeded(current);
    };

    const handleVisibilityOrFocus = () => {
      if (signingOutRef.current) return;
      const storedTimestamp = readStoredActivity();
      if (storedTimestamp && storedTimestamp > lastActivityRef.current) {
        lastActivityRef.current = storedTimestamp;
      }
      scheduleCheck();
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== IDLE_ACTIVITY_STORAGE_KEY || !event.newValue) return;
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
  }, [performIdleLogout, scheduleCheck, syncServerSessionIfNeeded]);

  return null;
}
