import { describe, expect, it } from "vitest";

import { readJsonBody } from "@/lib/api/http";

describe("readJsonBody", () => {
  it("rejects an oversized declared length without reading the body", async () => {
    let pulled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled = true;
          controller.enqueue(new TextEncoder().encode("{}"));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const request = new Request("http://localhost", {
      method: "POST",
      body,
      headers: { "content-length": "1048577" },
      duplex: "half",
    } as RequestInit);

    await expect(readJsonBody(request)).rejects.toMatchObject({ status: 413 });
    expect(pulled).toBe(false);
  });

  it("cancels the stream as soon as the byte cap is exceeded", async () => {
    let pulls = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulls += 1;
          if (pulls === 1) controller.enqueue(new Uint8Array(600_000));
          else if (pulls === 2) controller.enqueue(new Uint8Array(600_000));
          else {
            controller.enqueue(new Uint8Array(1));
            controller.close();
          }
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const request = new Request("http://localhost", {
      method: "POST",
      body,
      duplex: "half",
    } as RequestInit);

    await expect(readJsonBody(request)).rejects.toMatchObject({ status: 413 });
    expect(pulls).toBe(2);
    expect(cancelled).toBe(true);
  });
});
