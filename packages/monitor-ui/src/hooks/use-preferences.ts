// Preferences state (desktop-plan D4). localStorage is the store; autostart is
// the one setting whose truth lives in the OS (the plugin), so its cached
// value is reconciled against the plugin's is_enabled on mount and written
// only through the plugin commands. The wrapper's three commands are inlined
// verbatim (`plugin:autostart|…` via the shell transport) so this package
// keeps no @tauri-apps dependency; the viewer hides the switch instead
// (capabilities.autostart = false → settings 的自启开关不渲染，见 settings-dialog）。

import { useCallback, useEffect, useState } from "react";

import { setFormatPreferences } from "../lib/format-tokens";
import {
  loadPreferences,
  normalizePreferences,
  savePreferences,
  type Preferences,
} from "../lib/preferences";
import { useTransport } from "../transport/transport-context";

export function usePreferences() {
  const { invoke, capabilities } = useTransport();
  const [prefs, setPrefs] = useState<Preferences>(() => {
    const loaded = loadPreferences();

    // Publish the saved format before the first render reads a number: charts,
    // cards, tray labels and notification bodies call formatTokens() directly,
    // with no Provider/Context in between.
    setFormatPreferences(loaded);

    return loaded;
  });

  const update = useCallback((patch: Partial<Preferences>) => {
    setPrefs((prev) => {
      const next = normalizePreferences({ ...prev, ...patch });

      setFormatPreferences(next);
      savePreferences(next);

      return next;
    });
  }, []);

  // The OS registration wins: an entry removed in Task Manager, or a stale
  // cached flag, must not disagree with the switch the user sees.
  useEffect(() => {
    if (!capabilities.autostart) return;
    let cancelled = false;

    void invoke<boolean>("plugin:autostart|is_enabled")
      .then((enabled) => {
        if (cancelled) return;
        setPrefs((prev) => {
          if (prev.autostart === enabled) return prev;
          const next = { ...prev, autostart: enabled };

          savePreferences(next);

          return next;
        });
      })
      .catch(() => {
        // Plugin unavailable (older build) — keep the stored value.
      });

    return () => {
      cancelled = true;
    };
  }, [capabilities.autostart, invoke]);

  const setAutostart = useCallback(
    async (enabled: boolean) => {
      await invoke(`plugin:autostart|${enabled ? "enable" : "disable"}`);
      update({ autostart: enabled });
    },
    [invoke, update],
  );

  return { prefs, update, setAutostart };
}
