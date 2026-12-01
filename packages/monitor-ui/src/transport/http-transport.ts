// HTTP transport for the CLI local viewer (docs/local-viewer-plan.md §1/§4):
// maps the exact command names the monitor UI already uses onto the local
// server's endpoints. The token comes from the page URL itself
// (/t/<token>/…), so every request stays inside the one-time launch scope.
//
// Shell-only commands get client-side equivalents: open_in_browser is
// window.open (the viewer IS a browser), save_file_as / save_to_downloads
// become Blob downloads (a[download]; no cancel step — the SaveResult
// "cancelled" path is unreachable by construction), and the notification
// permission probe mirrors the plugin's webview branch
// (window.Notification.permission). Shell-absent commands (tray) short-
// circuit behind capabilities.tray anyway; the mappings here are defensive.

import type { TransportCapabilities, ViewerTransport } from "./types";

const CAPABILITIES: TransportCapabilities = {
  tray: false,
  autostart: false,
  updater: false,
  saveDialog: false,
  nativeNotify: true,
};

function extractTokenBase(href: string): string {
  const url = new URL(href);
  const match = /^\/t\/([0-9a-f]+)(\/|$)/.exec(url.pathname);

  return match !== null ? `${url.origin}/t/${match[1]}` : url.origin;
}

async function parseErrorResponse(response: Response): Promise<never> {
  let code = `http_${response.status}`;

  try {
    const payload = (await response.json()) as { error?: unknown };

    if (typeof payload.error === "string") code = payload.error;
  } catch {
    // 非 JSON 错误体 — 用状态码兜底
  }
  // lib/monitor.ts 的 isTooLargeError 按 message 含 "too large" 判定，
  // 413 必须携带该短语才能走容量墙降级路径。
  if (response.status === 413) {
    throw new Error(`tracker file too large (rejected by local server)`);
  }
  throw new Error(`viewer bridge error: ${code} (${response.status})`);
}

async function requestJson<T>(
  base: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(base + path, init);

  if (response.status === 204) return undefined as T;
  if (!response.ok) return parseErrorResponse(response);

  return (await response.json()) as T;
}

function post(base: string, path: string, body?: unknown): Promise<unknown> {
  return requestJson(
    base,
    path,
    body === undefined
      ? { method: "POST" }
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
  );
}

function downloadToFile(contents: unknown, filenameRaw: unknown): string {
  const bytes = Uint8Array.from(
    (Array.isArray(contents) ? contents : []).map(
      (value) => Number(value) & 0xff,
    ),
  );
  const filename = String(filenameRaw ?? "token-usage-export");
  const extension = filename.slice(filename.lastIndexOf(".")).toLowerCase();
  const mime =
    extension === ".csv"
      ? "text/csv;charset=utf-8"
      : extension === ".png"
        ? "image/png"
        : "application/octet-stream";
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Deferred revoke (T3.14, audit 2026-12-01): Firefox/Safari could cancel
  // the download when the blob URL died before the navigation settled.
  setTimeout(() => URL.revokeObjectURL(url), 1_000);

  return filename;
}

export function createHttpTransport(
  href: string = window.location.href,
): ViewerTransport {
  const base = extractTokenBase(href);
  const query = (
    args: Record<string, unknown>,
    keys: [string, ...string[]],
  ) => {
    const params = new URLSearchParams();

    for (const key of keys) {
      if (args[key] !== undefined && args[key] !== null) {
        params.set(key, String(args[key]));
      }
    }
    const text = params.toString();

    return text.length > 0 ? `&${text}` : "";
  };

  const invoke = async <T>(
    command: string,
    args: Record<string, unknown> = {},
  ): Promise<T> => {
    switch (command) {
      case "tracker_paths":
        return requestJson<T>(base, "/api/tracker-paths");
      case "read_tracker_file":
        // 桌面端 invoke 返回裸 string|null；HTTP 信封 {text} 在此解包，
        // 保证两端 command 语义同形（HTTP JSON 体是桌面 command 返回值的
        // 传输包装，见 docs/local-viewer-plan.md §4）。
        return (
          await requestJson<{ text: string | null }>(
            base,
            `/api/tracker?file=${encodeURIComponent(String(args.relPath ?? ""))}&mode=full`,
          )
        ).text as T;
      case "read_tracker_head":
        return (
          await requestJson<{ text: string | null }>(
            base,
            `/api/tracker?file=${encodeURIComponent(String(args.relPath ?? ""))}&mode=head` +
              query(args, ["maxBytes"]),
          )
        ).text as T;
      case "read_tracker_tail":
        return requestJson<T>(
          base,
          `/api/tracker?file=${encodeURIComponent(String(args.relPath ?? ""))}&mode=tail` +
            query(args, ["maxBytes"]),
        );
      case "read_instance_config":
        return requestJson<T>(base, "/api/instance-config");
      case "cli_info":
        return requestJson<T>(base, "/api/cli-info");
      case "run_cli":
        return post(base, "/api/cli", { args: args.args }) as Promise<T>;
      case "open_tracker_dir":
        // The UI says "tracker" (the desktop Rust literal); the CLI server
        // contract names the same directory "data" (guard.js). Map here so
        // the 设置「数据目录」button works in the viewer too (T1.5, audit
        // 2026-12-01) — "logs" passes through unchanged.
        return post(base, "/api/open-tracker-dir", {
          which: args.which === "tracker" ? "data" : args.which,
        }) as Promise<T>;
      case "device_login_start":
        return post(base, "/api/device-login/start") as Promise<T>;
      case "device_login_poll":
        return requestJson<T>(base, "/api/device-login/poll");
      case "device_login_cancel":
        return post(base, "/api/device-login/cancel") as Promise<T>;
      case "open_in_browser": {
        // http(s)-only, mirroring the desktop's open_url whitelist (T3.14).
        const target = String(args.url ?? "");

        if (!/^https?:\/\//i.test(target.trim())) {
          throw new Error("only http(s) URLs are allowed");
        }
        window.open(target, "_blank", "noopener,noreferrer");

        return undefined as T;
      }
      case "save_file_as":
      case "save_to_downloads":
        return downloadToFile(args.contents, args.filename) as T;
      case "plugin:notification|is_permission_granted":
        // 插件语义的 webview 分支：permission 非 default 时以本地为准。
        // Notification 可能不存在（老浏览器/沙箱上下文）——按未授权处理
        // 而不是 TypeError（T3.14）。
        if (typeof window.Notification === "undefined") return false as T;

        return (window.Notification.permission === "granted") as T;
      // 托盘命令在 viewer 永远不应到达（capabilities.tray = false 门控）；
      // 保守兜底成无操作，防御能力位与调用点的时序差。
      case "tray_status":
        return false as T;
      case "update_tray":
        return undefined as T;
      default:
        throw new Error(`viewer transport: unsupported command ${command}`);
    }
  };

  return { invoke, capabilities: CAPABILITIES };
}
