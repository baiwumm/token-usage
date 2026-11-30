// Viewer SPA 入口（docs/local-viewer-plan.md §1）：与桌面端 main.tsx/app.tsx
// 同构——Toast provider + MonitorBody——只是 transport 换成 HttpTransport，
// 且不注入 updater（设置里的更新段随之隐藏）。token 与 base 从页面 URL
// 自取（/t/<token>/），刷新后仍落在同一会话。
import { Toast } from "@heroui/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { createHttpTransport } from "./transport/http-transport";

import { MonitorBody, TransportProvider } from "./index";

import "./styles/viewer.css";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("missing #root mount element");
}

createRoot(rootElement).render(
  <StrictMode>
    <TransportProvider transport={createHttpTransport(window.location.href)}>
      <MonitorBody />
      <Toast.Provider placement="bottom end" />
    </TransportProvider>
  </StrictMode>,
);
