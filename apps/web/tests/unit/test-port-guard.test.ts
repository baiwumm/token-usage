import { createServer } from "node:http";

import { afterEach, describe, expect, it } from "vitest";

import { FakeSupabase } from "../helpers/fake-supabase";
import {
  FETCH_BAD_PORTS,
  isFetchAllowedPort,
  listenOnFetchSafePort,
  pickFetchSafePort,
} from "../helpers/http-port";

describe("Fetch-safe test TCP port allocation", () => {
  it("rejects every WHATWG Fetch bad port and invalid ports, allows normal ones", () => {
    for (const port of FETCH_BAD_PORTS) {
      expect(isFetchAllowedPort(port), `port ${port} must be rejected`).toBe(
        false,
      );
    }

    for (const port of [
      1, 25, 1719, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6666,
      6679, 6697, 10080,
    ]) {
      expect(isFetchAllowedPort(port)).toBe(false);
    }

    for (const port of [0, -1, 65536, 1.5, Number.NaN]) {
      expect(isFetchAllowedPort(port)).toBe(false);
    }

    for (const port of [80, 443, 3000, 54321, 65535]) {
      expect(isFetchAllowedPort(port)).toBe(true);
    }
  });

  it("pickFetchSafePort retries past blocked OS-assigned ports and fails closed", async () => {
    const sequence = [6666, 10080, 2049, 45678];
    let calls = 0;
    const chosen = await pickFetchSafePort(async () => {
      const next = sequence[calls];

      calls += 1;

      return next;
    });

    expect(chosen).toBe(45678);
    expect(calls).toBe(4);

    let stuckCalls = 0;

    await expect(
      pickFetchSafePort(async () => {
        stuckCalls += 1;

        return 6666;
      }, 5),
    ).rejects.toThrow(/Fetch-allowed TCP port/);
    expect(stuckCalls).toBe(5);
  });

  describe("live listeners", () => {
    let closeServer: (() => Promise<void>) | null = null;
    let fake: FakeSupabase | null = null;

    afterEach(async () => {
      if (closeServer) {
        await closeServer();
        closeServer = null;
      }
      if (fake) {
        await fake.close();
        fake = null;
      }
    });

    it("listenOnFetchSafePort binds an undici-reachable port on a bare http server", async () => {
      const server = createServer((_req, res) => {
        res.statusCode = 200;
        res.end("ok");
      });

      const port = await listenOnFetchSafePort(server);

      closeServer = () =>
        new Promise<void>((resolve) => server.close(() => resolve()));

      expect(isFetchAllowedPort(port)).toBe(true);
      const response = await fetch(`http://127.0.0.1:${port}/health`);

      expect(response.status).toBe(200);
      expect(await response.text()).toBe("ok");
    });

    it("FakeSupabase.listen serves fetch over an undici-allowed port", async () => {
      fake = new FakeSupabase();
      const url = await fake.listen();

      expect(isFetchAllowedPort(Number(new URL(url).port))).toBe(true);
      const response = await fetch(`${url}/auth/v1/user`, {
        headers: { Authorization: "Bearer unknown-test-token" },
      });

      expect(response.status).toBe(401);
    });
  });
});
