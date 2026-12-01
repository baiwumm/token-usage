import { describe, expect, it, vi } from "vitest";

// 桌面壳 transport 的最小契约（T2.6）：invoke 原样转发 Tauri core，listen 把
// Tauri 的 Event<T> 信封拆成裸载荷——monitor hooks 只消费裸载荷。

const tauriMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(
    async (
      _event: string,
      handler: (tauriEvent: { payload: unknown }) => void,
    ) => {
      handler({ payload: "unwrapped" });

      return () => undefined;
    },
  ),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriMocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: tauriMocks.listen }));

const { tauriTransport } = await import("./tauri-transport");

describe("tauriTransport", () => {
  it("invoke 原样转发命令与参数", async () => {
    tauriMocks.invoke.mockResolvedValueOnce({ command: "run_cli" });
    const result = await tauriTransport.invoke("run_cli", { args: ["status"] });

    expect(tauriMocks.invoke).toHaveBeenCalledWith("run_cli", {
      args: ["status"],
    });
    expect(result).toEqual({ command: "run_cli" });
  });

  it("listen 拆掉 Event 信封，只给 handler 裸载荷", async () => {
    const seen: unknown[] = [];
    const unlisten = await tauriTransport.listen?.(
      "tray-cli-done",
      (payload) => {
        seen.push(payload);
      },
    );

    expect(seen).toEqual(["unwrapped"]);
    expect(typeof unlisten).toBe("function");
  });

  it("桌面能力位全开", () => {
    expect(tauriTransport.capabilities).toEqual({
      tray: true,
      autostart: true,
      updater: true,
      saveDialog: true,
      nativeNotify: true,
    });
  });
});
