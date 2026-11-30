// Package barrel: the desktop shell composes the whole monitor tree from
// these exports; the viewer entry (P3, docs/local-viewer-plan.md) composes
// the same tree with its own transport.
export { MonitorBody } from "./components/monitor/monitor-body";
export { TransportProvider } from "./transport/provider";
export type {
  TransportCapabilities,
  TransportInvoke,
  TransportListen,
  UpdaterController,
  UpdaterState,
  ViewerTransport,
} from "./transport/types";
