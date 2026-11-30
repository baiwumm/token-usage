import type { ReactNode } from "react";
import type { ViewerTransport } from "./types";

import { TransportContextProvider } from "./transport-context";

/** Shell-provided transport injection point (see ./types.ts). */
export function TransportProvider({
  transport,
  children,
}: {
  transport: ViewerTransport;
  children: ReactNode;
}) {
  return (
    <TransportContextProvider value={transport}>
      {children}
    </TransportContextProvider>
  );
}
