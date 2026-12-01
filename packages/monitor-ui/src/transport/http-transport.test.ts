import { afterEach, describe, expect, it, vi } from "vitest";

import { createHttpTransport } from "./http-transport";

// node 环境下的 transport 契约单测：open_tracker_dir 的 "tracker"→"data"
// 映射（T1.5，2026-12-01 审计）与请求 URL 的 token 前缀拼接。完整指令面
// 契约测试归 T2.6；此处只钉住已修复的映射。
describe("createHttpTransport open_tracker_dir", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("把桌面字面量 tracker 映射为 CLI 契约的 data", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);

    const transport = createHttpTransport("http://127.0.0.1:8431/t/abc123/");

    await transport.invoke("open_tracker_dir", { which: "tracker" });

    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://127.0.0.1:8431/t/abc123/api/open-tracker-dir",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ which: "data" }),
      }),
    );
  });

  it("logs 原样透传", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);

    const transport = createHttpTransport("http://127.0.0.1:8431/t/abc123/");

    await transport.invoke("open_tracker_dir", { which: "logs" });

    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://127.0.0.1:8431/t/abc123/api/open-tracker-dir",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ which: "logs" }),
      }),
    );
  });
});
