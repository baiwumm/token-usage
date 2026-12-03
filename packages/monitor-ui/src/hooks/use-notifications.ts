// Delivery for D4 notifications: decide (pure, lib/notifications.ts) → send
// through the notification pipeline → persist the dedupe state. Checks run on
// every snapshot refresh plus a 30 s tick, so a due summary or a streak that
// started while the window was hidden still surfaces promptly.
//
// The window keeps running when closed to tray, which is what makes this a
// sufficient scheduler for D4; Rust-side scheduling stays out of scope.
//
// The notification plugin's desktop wrappers ARE the web Notification API
// (requestPermission / sendNotification literally construct window.Notification),
// with one webview-specific fallback: while the permission is still "default"
// the backend owns the truth (plugin:notification|is_permission_granted).
// Those semantics are inlined here over the shell transport so this package
// carries no @tauri-apps dependency — identical behavior on the desktop, and
// the viewer's HttpTransport maps the same command to the browser-native API.

import type { MonitorSnapshot } from "../lib/monitor";
import type { Preferences } from "../lib/preferences";
import type { TransportInvoke } from "../transport/types";
import type {
  DesktopNotification,
  NotificationState,
} from "../lib/notifications";

import { useEffect, useRef } from "react";

import {
  decideNotifications,
  loadNotificationState,
  saveNotificationState,
} from "../lib/notifications";
import { shouldPullBeforeNotification } from "../lib/monitor-polling";
import { useTransport } from "../transport/transport-context";

const CHECK_MS = 30_000;

async function deliver(
  invoke: TransportInvoke,
  notification: DesktopNotification,
): Promise<void> {
  const permission = window.Notification.permission;
  let granted =
    permission !== "default"
      ? permission === "granted"
      : await invoke<boolean>("plugin:notification|is_permission_granted");

  if (!granted) {
    granted = (await window.Notification.requestPermission()) === "granted";
  }
  if (!granted) return;
  new window.Notification(notification.title, {
    body: notification.body,
  });
}

export function useDesktopNotifications({
  prefs,
  snapshot,
  refreshBeforeNotify,
}: {
  prefs: Preferences;
  /** Null until the first local read lands. */
  snapshot: MonitorSnapshot | null;
  /** Pull once when the snapshot is stale before deciding whether to notify. */
  refreshBeforeNotify?: () => Promise<MonitorSnapshot | null>;
}): void {
  const { invoke } = useTransport();
  const invokeRef = useRef(invoke);
  const stateRef = useRef<NotificationState>(loadNotificationState());
  const inFlight = useRef(false);
  const enabled =
    prefs.dailySummary || prefs.failureAlerts || prefs.backlogAlerts;

  useEffect(() => {
    invokeRef.current = invoke;
  }, [invoke]);

  useEffect(() => {
    if (!enabled || snapshot === null) return;
    let cancelled = false;

    const tick = async () => {
      if (cancelled || inFlight.current) return;
      inFlight.current = true;
      try {
        let currentSnapshot = snapshot;

        if (
          refreshBeforeNotify &&
          shouldPullBeforeNotification(snapshot.updatedAt, Date.now())
        ) {
          const fresh = await refreshBeforeNotify();

          if (cancelled) return;
          if (fresh) currentSnapshot = fresh;
        }
        const { notifications, state } = decideNotifications({
          prefs,
          snapshot: currentSnapshot,
          nowMs: Date.now(),
          state: stateRef.current,
        });

        // Persist before sending: a crash between the two must not re-fire the
        // same alert on the next launch.
        stateRef.current = state;
        saveNotificationState(state);
        for (const notification of notifications) {
          await deliver(invokeRef.current, notification).catch(() => undefined);
        }
      } catch {
        // A failed check is not worth surfacing — the next tick retries.
      } finally {
        inFlight.current = false;
      }
    };

    void tick();
    const timer = window.setInterval(() => void tick(), CHECK_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [enabled, prefs, refreshBeforeNotify, snapshot]);
}
