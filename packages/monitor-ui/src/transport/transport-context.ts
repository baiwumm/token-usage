import type { ViewerTransport } from "./types";

import { createContext, useContext } from "react";

// null default + throwing hook: composing MonitorBody outside a
// TransportProvider is a programming error, not a runtime state.
const TransportContext = createContext<ViewerTransport | null>(null);

export const TransportContextProvider = TransportContext.Provider;

export function useTransport(): ViewerTransport {
  const transport = useContext(TransportContext);

  if (transport === null) {
    throw new Error("MonitorBody must render inside a <TransportProvider>");
  }

  return transport;
}
