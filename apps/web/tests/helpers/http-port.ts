import type { Server } from "node:net";

// WHATWG Fetch "bad ports" (enforced by undici before opening any socket, where
// it throws TypeError: fetch failed caused by Error: bad port). On Windows hosts
// whose TCP dynamic port range starts at 1024 (check with
// `netsh int ipv4 show dynamicport tcp`), `server.listen(0)` can hand out ports
// such as 2049, 3659, 5060, 6000, 6666 or 10080 — leaving the server listening
// while every fetch() to http://127.0.0.1:<port> fails immediately.
export const FETCH_BAD_PORTS: readonly number[] = [
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79,
  87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137,
  139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723,
  2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
  6679, 6697, 10080,
];

const FETCH_BAD_PORT_SET: ReadonlySet<number> = new Set(FETCH_BAD_PORTS);

export function isFetchAllowedPort(port: number): boolean {
  return (
    Number.isInteger(port) &&
    port >= 1 &&
    port <= 65535 &&
    !FETCH_BAD_PORT_SET.has(port)
  );
}

// Pure retry loop with an injectable port allocator, so tests can simulate an OS
// handing out blocked ports without needing to bind them.
export async function pickFetchSafePort(
  attempt: () => Promise<number>,
  maxAttempts = 50,
): Promise<number> {
  for (let i = 0; i < maxAttempts; i++) {
    const port = await attempt();

    if (isFetchAllowedPort(port)) return port;
  }
  throw new Error(
    `Failed to allocate a Fetch-allowed TCP port in ${maxAttempts} attempts`,
  );
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function listenOnce(server: Server): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const cleanup = () => {
      server.off("error", onError);
      server.off("listening", onListening);
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onListening = () => {
      cleanup();
      const address = server.address();

      resolve(typeof address === "object" && address ? address.port : 0);
    };

    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(0, "127.0.0.1");
  });
}

export async function listenOnFetchSafePort(server: Server): Promise<number> {
  return pickFetchSafePort(async () => {
    const port = await listenOnce(server);

    if (!isFetchAllowedPort(port)) {
      await closeServer(server);
    }

    return port;
  });
}
