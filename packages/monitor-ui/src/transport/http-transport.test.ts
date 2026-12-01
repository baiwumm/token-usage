import { afterEach, describe, expect, it, vi } from "vitest";

import { createHttpTransport } from "./http-transport";

// HttpTransport 指令 → CLI server 路由契约（T2.6，2026-12-01 审计；node 环境跑
// fetch mock，window/document 相关指令用 stub globals）。每条用例断言请求 URL
// 与载荷形状，锁住 monitor-ui 与 packages/cli/src/server 的两端契约。

// extractTokenBase 产出不带尾斜杠的 token 基址（与真实 URL 解析一致）。
const BASE = "http://127.0.0.1:8431/t/abc123";

function okResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeFetch() {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });

      return okResponse({ ok: true });
    },
  );

  vi.stubGlobal("fetch", fetchMock);

  return calls;
}

async function lastCall(
  command: string,
  args: Record<string, unknown> = {},
): Promise<{ url: string; init?: RequestInit }> {
  const calls = makeFetch();
  const transport = createHttpTransport(BASE);

  await transport.invoke(command, args);
  expect(calls.length).toBe(1);

  return calls[0];
}

describe("HttpTransport command → route contract", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("tracker_paths → GET /api/tracker-paths", async () => {
    const { url, init } = await lastCall("tracker_paths");

    expect(url).toBe(`${BASE}/api/tracker-paths`);
    expect(init?.method).toBeUndefined();
  });

  it("read_tracker_file → mode=full 并解包 {text} 信封", async () => {
    const fetchMock = vi.fn(async () => okResponse({ text: "rows" }));

    vi.stubGlobal("fetch", fetchMock);
    const transport = createHttpTransport(BASE);
    const result = await transport.invoke<string | null>("read_tracker_file", {
      relPath: "queue.jsonl",
    });

    expect(result).toBe("rows");
    expect(fetchMock).toHaveBeenCalledWith(
      `${BASE}/api/tracker?file=queue.jsonl&mode=full`,
      undefined,
    );
  });

  it("read_tracker_head / tail 带 maxBytes 查询", async () => {
    const head = await lastCall("read_tracker_head", {
      relPath: "session.queue.jsonl",
      maxBytes: 4096,
    });

    expect(head.url).toBe(
      `${BASE}/api/tracker?file=session.queue.jsonl&mode=head&maxBytes=4096`,
    );

    const tail = await lastCall("read_tracker_tail", {
      relPath: "queue.jsonl",
    });

    expect(tail.url).toBe(`${BASE}/api/tracker?file=queue.jsonl&mode=tail`);
  });

  it("run_cli → POST /api/cli {args}", async () => {
    const { url, init } = await lastCall("run_cli", {
      args: ["sync", "--auto"],
    });

    expect(url).toBe(`${BASE}/api/cli`);
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify({ args: ["sync", "--auto"] }));
  });

  it("device_login 三指令路由正确", async () => {
    const start = await lastCall("device_login_start");

    expect(start.url).toBe(`${BASE}/api/device-login/start`);
    expect(start.init?.method).toBe("POST");

    const poll = await lastCall("device_login_poll");

    expect(poll.url).toBe(`${BASE}/api/device-login/poll`);

    const cancel = await lastCall("device_login_cancel");

    expect(cancel.url).toBe(`${BASE}/api/device-login/cancel`);
    expect(cancel.init?.method).toBe("POST");
  });

  it("413 错误携带 too large 短语（容量墙降级契约）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ error: "too_large" }, 413)),
    );
    const transport = createHttpTransport(BASE);

    await expect(
      transport.invoke("read_tracker_file", { relPath: "queue.jsonl" }),
    ).rejects.toThrow(/too large/);
  });

  it("把桌面字面量 tracker 映射为 CLI 契约的 data", async () => {
    const { url, init } = await lastCall("open_tracker_dir", {
      which: "tracker",
    });

    expect(url).toBe(`${BASE}/api/open-tracker-dir`);
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify({ which: "data" }));
  });

  it("logs 原样透传", async () => {
    const { init } = await lastCall("open_tracker_dir", { which: "logs" });

    expect(init?.body).toBe(JSON.stringify({ which: "logs" }));
  });

  it("open_in_browser 走 window.open 且带 noopener", () => {
    const open = vi.fn();

    vi.stubGlobal("window", { open });

    const transport = createHttpTransport(BASE);

    transport.invoke("open_in_browser", { url: "https://app.token-usage.cc" });

    expect(open).toHaveBeenCalledWith(
      "https://app.token-usage.cc",
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("save_file_as 走 Blob 下载并返回文件名", async () => {
    const anchor: Record<string, unknown> = {
      click: () => {},
      remove: () => {},
    };

    vi.stubGlobal("document", {
      createElement: () => anchor,
      body: { append: () => {} },
    });
    URL.createObjectURL = vi.fn(() => "blob:test");
    URL.revokeObjectURL = vi.fn();

    const transport = createHttpTransport(BASE);
    const filename = await transport.invoke<string>("save_file_as", {
      contents: [104, 105],
      filename: "token-usage-sessions.csv",
    });

    expect(filename).toBe("token-usage-sessions.csv");
    expect(anchor.download).toBe("token-usage-sessions.csv");
  });

  it("未知指令抛错", async () => {
    const transport = createHttpTransport(BASE);

    await expect(transport.invoke("totally_unknown")).rejects.toThrow(
      /unsupported command/,
    );
  });
});
