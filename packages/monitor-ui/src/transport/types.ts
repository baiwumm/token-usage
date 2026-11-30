// Shell-UI seam (docs/local-viewer-plan.md §1): the monitor tree never imports
// @tauri-apps directly — every bridge call goes through the ViewerTransport
// the owning shell provides. The desktop shell injects a Tauri-backed
// transport (all capabilities on); the CLI viewer injects an HTTP-backed one
// (tray/autostart/updater off, notify via web Notification).

/** Feature bits the UI reads to render/hide shell-owned affordances. */
export interface TransportCapabilities {
  /** Tray exists: TrayNote, tray event listeners and update_tray pushes. */
  tray: boolean;
  /** OS launch-at-login is real (settings entry wired to plugin commands). */
  autostart: boolean;
  /** In-app updater exists (settings 更新 section rendered). */
  updater: boolean;
  /** save_file_as / save_to_downloads land on the real filesystem. */
  saveDialog: boolean;
  /** System notifications via the notification plugin (webview routing). */
  nativeNotify: boolean;
}

export type TransportInvoke = <T = unknown>(
  command: string,
  args?: Record<string, unknown>,
) => Promise<T>;

/**
 * Shell event subscription (Tauri `listen`). Absent on the HTTP transport —
 * the viewer has no tray pushing events into the page.
 */
export type TransportListen = <T = unknown>(
  event: string,
  handler: (payload: T) => void,
) => Promise<() => void>;

export interface ViewerTransport {
  invoke: TransportInvoke;
  listen?: TransportListen;
  capabilities: TransportCapabilities;
}

/** D5 updater state the desktop shell passes down; the viewer omits it. */
export interface UpdaterState {
  status: "idle" | "checking" | "downloading";
  /** Newest version seen upstream; null until a check finds one. */
  availableVersion: string | null;
  /** Running app version (tauri.conf.json), for the settings label. */
  currentVersion: string | null;
}

export type UpdaterController = UpdaterState & {
  /** `install: false` only reports; `install: true` downloads and relaunches. */
  checkForUpdates: (install: boolean) => Promise<void>;
};
