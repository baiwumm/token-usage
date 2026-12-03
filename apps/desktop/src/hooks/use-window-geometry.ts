// Window geometry memory (desktop-2026-11.md 附录（原 desktop-plan）§12.1, D11): the window position /
// size / maximized flag persist in localStorage and restore before the
// window shows. The config starts the window hidden (`visible: false`), this
// hook applies the saved geometry, then calls show() — no startup jump; a
// Rust watchdog shows the window anyway if the webview never gets here.
// Size restores as logical px so a saved 400px window stays 400 CSS px on a
// different-DPI monitor; the position is physical px and validated against
// the current monitors, so an unplugged display cannot strand it off-screen.
//
// T3.14 (audit 2026-12-01): the save path used to gate on isVisible() AFTER a
// 300ms debounce — the Rust close handler hides the window first, so
// close/hide saves aborted EVERY time; maximized frames stored their full
// screen dimensions as width/height; and an off-screen position also dropped
// the size restore. All fixed below.

import {
  getCurrentWindow,
  availableMonitors,
  LogicalSize,
  PhysicalPosition,
} from "@tauri-apps/api/window";
import { useEffect } from "react";

const GEOMETRY_KEY = "tokenusage.desktop.window";

interface WindowGeometry {
  width: number;
  height: number;
  x: number;
  y: number;
  maximized: boolean;
}

const MIN_WIDTH = 340;
const MIN_HEIGHT = 480;
const SAVE_DEBOUNCE_MS = 300;

function readGeometry(): WindowGeometry | null {
  try {
    const raw = window.localStorage.getItem(GEOMETRY_KEY);

    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);

    if (parsed === null || typeof parsed !== "object") return null;
    const source = parsed as Partial<Record<keyof WindowGeometry, unknown>>;

    if (
      typeof source.width !== "number" ||
      typeof source.height !== "number" ||
      typeof source.x !== "number" ||
      typeof source.y !== "number"
    ) {
      return null;
    }

    return {
      width: Math.max(MIN_WIDTH, Math.round(source.width)),
      height: Math.max(MIN_HEIGHT, Math.round(source.height)),
      x: Math.round(source.x),
      y: Math.round(source.y),
      maximized: source.maximized === true,
    };
  } catch {
    return null;
  }
}

function saveGeometry(geometry: WindowGeometry): void {
  try {
    window.localStorage.setItem(GEOMETRY_KEY, JSON.stringify(geometry));
  } catch {
    // Quota or disabled storage — the geometry just does not persist.
  }
}

/** Position must land within a real monitor's area (8px slack, plus a
 *  titlebar row at the top edge). */
async function positionOnScreen(x: number, y: number): Promise<boolean> {
  try {
    const monitors = await availableMonitors();

    return monitors.some(
      (monitor) =>
        x >= monitor.position.x - 8 &&
        x < monitor.position.x + monitor.size.width - 8 &&
        y >= monitor.position.y - 8 &&
        y < monitor.position.y + monitor.size.height - 32,
    );
  } catch {
    return false;
  }
}

export function useWindowGeometry(): void {
  useEffect(() => {
    const win = getCurrentWindow();
    let saveTimer: number | null = null;

    // One IPC round per value (T3.14): the old save awaited innerSize() /
    // scaleFactor() / outerPosition() TWICE each — six calls per save.
    const collect = async (): Promise<WindowGeometry> => {
      const [scale, size, position, maximized] = await Promise.all([
        win.scaleFactor(),
        win.innerSize(),
        win.outerPosition(),
        win.isMaximized(),
      ]);
      const logical = size.toLogical(scale);

      return {
        width: Math.round(logical.width),
        height: Math.round(logical.height),
        x: position.x,
        y: position.y,
        maximized,
      };
    };

    const writeSave = async (): Promise<void> => {
      try {
        // No isVisible() gate here: the Rust close handler hides the window
        // BEFORE this debounce lands, so the gate made close/hide saves
        // abort every time — saving while hidden is exactly the point.
        const geometry = await collect();

        if (
          !geometry.maximized &&
          (geometry.width < MIN_WIDTH || geometry.height < MIN_HEIGHT)
        ) {
          return;
        }
        // A maximized frame must not store its full-screen dimensions as the
        // user's size: keep the previous normal width/height so un-maximizing
        // restores it (first-ever run keeps the collected size — acceptable).
        if (geometry.maximized) {
          const previous = readGeometry();

          if (previous && !previous.maximized) {
            saveGeometry({
              ...geometry,
              width: previous.width,
              height: previous.height,
            });

            return;
          }
        }
        saveGeometry(geometry);
      } catch {
        // The window went away mid-save — nothing worth reporting.
      }
    };

    const scheduleSave = () => {
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        saveTimer = null;
        void writeSave();
      }, SAVE_DEBOUNCE_MS);
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") scheduleSave();
    };

    document.addEventListener("visibilitychange", onHide);
    const unlisteners: Array<Promise<() => void>> = [
      win.onMoved(scheduleSave),
      win.onResized(scheduleSave),
      // The Rust close handler hides the window; capture the geometry at the
      // same moment from the webview side.
      win.onCloseRequested(() => {
        scheduleSave();
      }),
    ];

    void (async () => {
      try {
        const geometry = readGeometry();

        if (geometry) {
          if (geometry.maximized) {
            await win.maximize();
          } else {
            // Size restores even when the position is stale (unplugged
            // monitor): dropping the user's preferred size along with the
            // position was strictly worse (T3.14).
            await win.setSize(new LogicalSize(geometry.width, geometry.height));
            if (await positionOnScreen(geometry.x, geometry.y)) {
              await win.setPosition(
                new PhysicalPosition(geometry.x, geometry.y),
              );
            }
          }
        }
        await win.show();
      } catch {
        // Never leave the window hidden over a failed restore.
        try {
          await win.show();
        } catch {
          // The Rust watchdog covers this layer too.
        }
      }
    })();

    return () => {
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      document.removeEventListener("visibilitychange", onHide);
      void Promise.all(unlisteners)
        .then((unlisten) => {
          for (const off of unlisten) off();
        })
        .catch(() => {
          // Unmount races a pending listener registration — nothing to do.
        });
    };
  }, []);
}
