import { Toast } from "@heroui/react";
import { MonitorBody, TransportProvider } from "@token-usage/monitor-ui";

import { useUpdater } from "@/hooks/use-updater";
import { tauriTransport } from "@/lib/tauri-transport";
import { useWindowGeometry } from "@/hooks/use-window-geometry";

/** Root composition for the monitor window. */
export function App() {
  // Restore-then-show before anything renders (D11 geometry memory).
  useWindowGeometry();
  // D5 updater lives in the shell (plugin natives, Ed25519 verification);
  // the monitor UI only renders its state (settings 更新 section).
  const updater = useUpdater();

  return (
    <TransportProvider transport={tauriTransport}>
      <MonitorBody updater={updater} />
      <Toast.Provider placement="bottom end" />
    </TransportProvider>
  );
}
