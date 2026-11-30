// The desktop shell's transport (docs/local-viewer-plan.md §1): every
// capability is real in the Tauri process — tray, launch-at-login, the
// plugin-updater, OS save dialogs and plugin-routed notifications — so all
// bits are on and the monitor UI renders its full surface.
//
// The listener wraps Tauri's Event<T> envelope into the transport's bare
// payload shape, which is what every monitor hook consumes.

import type { ViewerTransport } from "@token-usage/monitor-ui";

import { invoke } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";

export const tauriTransport: ViewerTransport = {
  invoke,
  listen: <T>(event: string, handler: (payload: T) => void) =>
    tauriListen<T>(event, (tauriEvent) => handler(tauriEvent.payload)),
  capabilities: {
    tray: true,
    autostart: true,
    updater: true,
    saveDialog: true,
    nativeNotify: true,
  },
};
