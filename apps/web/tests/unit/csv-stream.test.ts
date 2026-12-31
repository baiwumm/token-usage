import { describe, expect, it } from "vitest";

import { createUtf8Stream } from "@/lib/api/csv-stream";

describe("UTF-8 CSV stream", () => {
  it("encodes one bounded chunk per pull and closes after the last chunk", async () => {
    const reader = createUtf8Stream([
      "\uFEFFheader\r\n",
      "中文\r\n",
    ]).getReader();
    const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

    expect(decoder.decode((await reader.read()).value)).toBe(
      "\uFEFFheader\r\n",
    );
    expect(decoder.decode((await reader.read()).value)).toBe("中文\r\n");
    expect(await reader.read()).toEqual({ done: true, value: undefined });
  });

  it("releases pending chunks when the consumer cancels", async () => {
    const reader = createUtf8Stream(["first", "second"]).getReader();

    expect((await reader.read()).done).toBe(false);
    await reader.cancel();
    expect(await reader.read()).toEqual({ done: true, value: undefined });
  });
});
