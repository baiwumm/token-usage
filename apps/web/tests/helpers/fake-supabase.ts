// In-memory PostgREST + Supabase Auth emulator for contract tests.
//
// Implements exactly the surface the route handlers use — select filters
// (eq/is/gt), order/limit/offset, insert with unique-constraint 409s, upsert
// (merge/ignore-duplicates), update with returning, and /auth/v1/user —
// so golden tests exercise the real handlers against realistic DB semantics
// (including last-wins upserts) without a live Supabase project.

import {
  createServer,
  type Server,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createHash, randomUUID } from "node:crypto";

import { listenOnFetchSafePort } from "./http-port";

export type Row = Record<string, unknown>;

/** Forced /auth/v1/user rejection, so tests can cover 400-style verdicts. */
export interface AuthUserError {
  status: number;
  message: string;
}

export interface AuthUserRecord {
  id: string;
  email: string;
}

export interface IssuedSession {
  accessToken: string;
  refreshToken: string;
  userId: string;
  grant: string;
}

export interface OtpChallenge {
  authCode: string;
  email: string;
  challenge: string;
}

type UniqueConstraint = {
  name: string;
  columns: string[];
  partial?: (row: Row) => boolean;
};

type TableDef = {
  rows: Row[];
  unique: UniqueConstraint[];
  generate?: string[]; // columns filled with defaults when missing
  defaults?: Row; // column defaults applied when the row omits them (e.g. '')
};

const now = () => new Date().toISOString();

function defaultTables(): Record<string, TableDef> {
  return {
    token_dataset_generation: {
      rows: [
        {
          singleton: true,
          generation: 1,
          updated_at: now(),
        },
      ],
      generate: [],
      unique: [
        { name: "token_dataset_generation_pkey", columns: ["singleton"] },
      ],
    },
    token_devices: {
      rows: [],
      generate: ["id", "created_at", "updated_at"],
      unique: [
        {
          name: "token_devices_machine_unique",
          columns: ["user_id", "machine_id"],
          partial: (r) => r.revoked_at == null,
        },
        {
          name: "token_devices_active_unique",
          columns: ["user_id", "platform", "device_name"],
          partial: (r) => r.revoked_at == null,
        },
      ],
    },
    token_device_tokens: {
      rows: [],
      generate: ["id", "created_at"],
      unique: [
        { name: "token_device_tokens_token_hash_key", columns: ["token_hash"] },
      ],
    },
    token_device_codes: {
      rows: [],
      generate: ["created_at"],
      unique: [
        { name: "token_device_codes_pkey", columns: ["device_code"] },
        { name: "token_device_codes_user_code_key", columns: ["user_code"] },
      ],
    },
    token_usage_hourly: {
      rows: [],
      generate: ["created_at", "updated_at"],
      // contract v2 (2026-11-03): project_key is part of the identity; the
      // real column is NOT NULL DEFAULT '' (a PK column cannot be NULL).
      defaults: { project_key: "" },
      unique: [
        {
          name: "token_usage_hourly_pkey",
          columns: [
            "user_id",
            "device_id",
            "hour_start",
            "source",
            "model",
            "project_key",
          ],
        },
      ],
    },
    token_account_session_states: {
      rows: [],
      generate: ["created_at", "updated_at"],
      unique: [
        {
          name: "token_account_session_states_pkey",
          columns: ["user_id", "source", "session_id"],
        },
      ],
    },
    token_sessions: {
      rows: [],
      generate: ["id", "created_at", "updated_at"],
      unique: [
        {
          name: "token_sessions_user_id_device_id_source_session_id_key",
          columns: ["user_id", "device_id", "source", "session_id"],
        },
      ],
    },
    token_sync_runs: {
      rows: [],
      generate: ["id", "created_at", "updated_at"],
      unique: [
        {
          name: "token_sync_runs_user_id_device_id_run_id_key",
          columns: ["user_id", "device_id", "run_id"],
        },
      ],
    },
    token_achievement_seen: {
      rows: [],
      generate: ["created_at", "updated_at"],
      unique: [{ name: "token_achievement_seen_pkey", columns: ["user_id"] }],
    },
    token_public_badge_settings: {
      rows: [],
      generate: ["created_at", "updated_at"],
      unique: [
        { name: "token_public_badge_settings_pkey", columns: ["user_id"] },
      ],
    },
    // Public badge model v2 (2026-11-13): one row per badge, token stored in
    // plaintext, display defaults on the row, revocation as a timestamp.
    token_public_badges: {
      rows: [],
      generate: ["id", "created_at", "updated_at"],
      unique: [
        { name: "token_public_badges_pkey", columns: ["id"] },
        { name: "token_public_badges_token_key", columns: ["token"] },
      ],
    },
    token_allowed_emails: {
      rows: [],
      generate: ["created_at"],
      unique: [{ name: "token_allowed_emails_email_key", columns: ["email"] }],
    },
    // contract v3 (2026-11-06): ingest `projects` keeps one repo detection
    // per device; the dashboard's manual project profile lives in its own
    // table, which ingest never writes.
    token_project_repos: {
      rows: [],
      generate: ["created_at", "updated_at"],
      unique: [
        {
          name: "token_project_repos_pkey",
          columns: ["user_id", "device_id", "project_key"],
        },
      ],
    },
    token_project_profiles: {
      rows: [],
      generate: ["created_at", "updated_at"],
      unique: [
        {
          name: "token_project_profiles_pkey",
          columns: ["user_id", "project_key"],
        },
      ],
    },
  };
}

function compareValues(a: unknown, b: unknown): number {
  if (a == null && b == null) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;

  return String(a).localeCompare(String(b));
}

function matchesFilter(
  row: Row,
  column: string,
  operator: string,
  value: string,
): boolean {
  const cell = row[column];

  switch (operator) {
    case "eq":
      return cell != null && String(cell) === value;
    case "neq":
      return cell == null || String(cell) !== value;
    case "gt":
      return cell != null && compareValues(cell, value) > 0;
    case "gte":
      return cell != null && compareValues(cell, value) >= 0;
    case "lt":
      return cell != null && compareValues(cell, value) < 0;
    case "in": {
      const body =
        value.startsWith("(") && value.endsWith(")")
          ? value.slice(1, -1)
          : value;

      return body.split(",").some((item) => {
        const candidate = item.replace(/^"|"$/g, "");

        return cell != null && String(cell) === candidate;
      });
    }
    case "is":
      if (value === "null") return cell == null;
      if (value === "not.null") return cell != null;

      return String(cell) === value;
    default:
      return false;
  }
}

export class FakeSupabase {
  private server: Server | null = null;
  private port = 0;
  tables = defaultTables();
  requests: Array<{
    method: string;
    table: string | null;
    query: string;
  }> = [];
  // device token → auth user accepted by /auth/v1/user
  authUsers = new Map<string, { id: string; email: string | null }>();
  // Tokens the fake Auth server rejects with a non-401 4xx (e.g. the 400
  // session_not_found some GoTrue versions return for a revoked session).
  authUserErrors = new Map<string, AuthUserError>();
  // Supabase Auth surface (M2): email+password accounts, refresh tokens,
  // pending PKCE magic-link challenges, and every session minted so far.
  authPasswordUsers = new Map<string, AuthUserRecord & { password: string }>();
  usersByEmail = new Map<string, AuthUserRecord>();
  refreshTokens = new Map<string, AuthUserRecord>();
  otpChallenges = new Map<string, OtpChallenge>();
  issuedSessions: IssuedSession[] = [];
  // Admin user metadata (the badge avatar loader reads user_metadata) and the
  // public storage objects it may inline (docs/badge.md §5.2). Keys are object
  // paths inside the avatars bucket (project logos nest under
  // <user_id>/projects/).
  adminUsers = new Map<string, { user_metadata: Record<string, unknown> }>();
  storageObjects = new Map<string, { type: string; body: Buffer }>();
  // Existing storage buckets; tests delete "avatars" to simulate a deployment
  // without the optional bucket.
  buckets = new Set<string>(["avatars"]);
  storageUploadError: { status: number; message: string } | null = null;
  // Most recent magic-link request, exposed so tests can play the role of the
  // email body (the auth code the user would click).
  lastOtp: OtpChallenge | null = null;
  // Test hook: force N writes into a table to fail with 409 (unique violation).
  conflictInjection: { table: string; times: number } | null = null;

  reset(): void {
    this.tables = defaultTables();
    this.requests = [];
    this.conflictInjection = null;
    this.authUsers.clear();
    this.authUserErrors.clear();
    this.authPasswordUsers.clear();
    this.usersByEmail.clear();
    this.refreshTokens.clear();
    this.otpChallenges.clear();
    this.issuedSessions = [];
    this.lastOtp = null;
    this.adminUsers.clear();
    this.storageObjects.clear();
    this.buckets = new Set(["avatars"]);
    this.storageUploadError = null;
  }

  async listen(): Promise<string> {
    const server = createServer((req, res) => {
      void this.handle(req, res).catch((error) => {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ message: String(error) }));
      });
    });

    this.server = server;
    try {
      this.port = await listenOnFetchSafePort(server);
    } catch (error) {
      this.server = null;
      throw error;
    }

    return `http://127.0.0.1:${this.port}`;
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  async close(): Promise<void> {
    if (!this.server) return;
    const server = this.server;

    this.server = null;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  table(name: string): Row[] {
    return this.tables[name]?.rows ?? [];
  }

  // ---- Supabase Auth surface (M2) -------------------------------------

  /** Register an email+password account (and make the user resolvable). */
  registerPasswordUser(
    email: string,
    password: string,
    id = randomUUID(),
  ): AuthUserRecord {
    const record = { id, email, password };

    this.authPasswordUsers.set(email, record);
    this.usersByEmail.set(email, { id, email });

    return record;
  }

  private base64url(value: string): string {
    return Buffer.from(value, "utf8").toString("base64url");
  }

  /** Mint a 3-part JWT access token bound to the user (GoTrue-shaped). */
  private mintAccessToken(user: AuthUserRecord): string {
    const header = this.base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const payload = this.base64url(
      JSON.stringify({
        sub: user.id,
        email: user.email,
        aud: "authenticated",
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    );

    return `${header}.${payload}.fakesig`;
  }

  /**
   * Issue a full session for the user: access token resolvable by
   * /auth/v1/user, refresh token accepted by grant_type=refresh_token.
   */
  mintSession(user: AuthUserRecord, grant: string): IssuedSession {
    const accessToken = this.mintAccessToken(user);
    const refreshToken = `fake-refresh-${randomUUID()}`;

    this.authUsers.set(accessToken, { id: user.id, email: user.email });
    this.refreshTokens.set(refreshToken, user);
    const session = { accessToken, refreshToken, userId: user.id, grant };

    this.issuedSessions.push(session);

    return session;
  }

  private goTrueUser(user: AuthUserRecord): Row {
    return {
      id: user.id,
      aud: "authenticated",
      email: user.email,
      email_confirmed_at: new Date().toISOString(),
      phone: "",
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }

  private sessionPayload(session: IssuedSession, user: AuthUserRecord): Row {
    return {
      access_token: session.accessToken,
      token_type: "bearer",
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: session.refreshToken,
      user: this.goTrueUser(user),
    };
  }

  private async readJsonBody(req: IncomingMessage): Promise<Row> {
    const raw = await this.readBody(req);

    try {
      return JSON.parse(raw) as Row;
    } catch {
      return {};
    }
  }

  private invalidGrant(res: ServerResponse, description: string): void {
    this.json(res, 400, {
      error: "invalid_grant",
      error_description: description,
    });
  }

  private async handleOtp(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const body = await this.readJsonBody(req);
    const email = String(body.email || "").trim();

    if (!email) return this.invalidGrant(res, "Email is required");

    // GoTrue magic-link PKCE: the email carries the S256 challenge; the
    // returned auth code is what the user would click in the email body.
    const authCode = randomUUID().replace(/-/g, "");
    const otp: OtpChallenge = {
      authCode,
      email,
      challenge: String(body.code_challenge || ""),
    };

    this.otpChallenges.set(authCode, otp);
    this.lastOtp = otp;

    return this.json(res, 200, {});
  }

  private async handleTokenGrant(
    grantType: string,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const body = await this.readJsonBody(req);

    if (grantType === "password") {
      const email = String(body.email || "").trim();
      const account = this.authPasswordUsers.get(email);

      if (!account || account.password !== String(body.password || "")) {
        return this.invalidGrant(res, "Invalid login credentials");
      }

      return this.json(
        res,
        200,
        this.sessionPayload(this.mintSession(account, grantType), account),
      );
    }

    if (grantType === "pkce") {
      const authCode = String(body.auth_code || "");
      const otp = this.otpChallenges.get(authCode);

      if (!otp)
        return this.invalidGrant(
          res,
          "Invalid flow state, no valid flow found",
        );

      const expected = createHash("sha256")
        .update(String(body.code_verifier || ""))
        .digest("base64url");

      if (expected !== otp.challenge) {
        return this.invalidGrant(res, "PKCE code verifier does not match");
      }
      this.otpChallenges.delete(authCode);

      const user = this.usersByEmail.get(otp.email) ?? {
        id: randomUUID(),
        email: otp.email,
      };

      this.usersByEmail.set(user.email, user);

      return this.json(
        res,
        200,
        this.sessionPayload(this.mintSession(user, grantType), user),
      );
    }

    if (grantType === "refresh_token") {
      const refreshToken = String(body.refresh_token || "");
      const user = this.refreshTokens.get(refreshToken);

      if (!user) return this.invalidGrant(res, "Invalid Refresh Token");
      this.refreshTokens.delete(refreshToken);

      return this.json(
        res,
        200,
        this.sessionPayload(this.mintSession(user, grantType), user),
      );
    }

    return this.invalidGrant(
      res,
      `Unsupported grant type: ${grantType || "(none)"}`,
    );
  }

  private json(res: ServerResponse, status: number, body: unknown): void {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(body));
  }

  private async readBody(req: IncomingMessage): Promise<string> {
    return (await this.readRawBody(req)).toString("utf8");
  }

  private async readRawBody(req: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];

    for await (const chunk of req) chunks.push(chunk as Buffer);

    return Buffer.concat(chunks);
  }

  private bucketNotFound(res: ServerResponse): void {
    // Storage API shape for a missing bucket.
    this.json(res, 400, {
      statusCode: "404",
      error: "Bucket not found",
      message: "Bucket not found",
    });
  }

  // Storage surface used by the server (service-role): bucket lookup,
  // binary-safe upload and bulk remove, mirroring storage-js requests.
  private async handleStorage(
    path: string,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<boolean> {
    const bucketMatch = path.match(/^\/storage\/v1\/bucket\/([^/]+)$/);

    if (bucketMatch && req.method === "GET") {
      const id = decodeURIComponent(bucketMatch[1]);

      if (!this.buckets.has(id)) {
        this.bucketNotFound(res);

        return true;
      }
      this.json(res, 200, { id, name: id, public: true });

      return true;
    }

    const removeMatch = path.match(/^\/storage\/v1\/object\/([^/]+)$/);

    if (removeMatch && req.method === "DELETE") {
      const bucket = decodeURIComponent(removeMatch[1]);

      if (!this.buckets.has(bucket)) {
        this.bucketNotFound(res);

        return true;
      }
      const body = await this.readJsonBody(req);
      const prefixes = Array.isArray(body.prefixes)
        ? (body.prefixes as unknown[]).map(String)
        : [];
      const removed = prefixes.filter((name) =>
        this.storageObjects.delete(name),
      );

      this.json(
        res,
        200,
        removed.map((name) => ({ name, bucket_id: bucket })),
      );

      return true;
    }

    const uploadMatch = path.match(
      /^\/storage\/v1\/object\/(?!public\/)([^/]+)\/(.+)$/,
    );

    if (uploadMatch && req.method === "POST") {
      const bucket = decodeURIComponent(uploadMatch[1]);
      const name = decodeURIComponent(uploadMatch[2]);

      if (!this.buckets.has(bucket)) {
        this.bucketNotFound(res);

        return true;
      }
      if (this.storageUploadError) {
        this.json(res, this.storageUploadError.status, {
          statusCode: String(this.storageUploadError.status),
          error:
            this.storageUploadError.status === 413
              ? "Payload too large"
              : "Storage error",
          message: this.storageUploadError.message,
        });

        return true;
      }
      if (this.storageObjects.has(name) && req.headers["x-upsert"] !== "true") {
        this.json(res, 400, {
          statusCode: "409",
          error: "Duplicate",
          message: "The resource already exists",
        });

        return true;
      }
      const body = await this.readRawBody(req);

      this.storageObjects.set(name, {
        type: String(req.headers["content-type"] || ""),
        body,
      });
      this.json(res, 200, { Id: randomUUID(), Key: `${bucket}/${name}` });

      return true;
    }

    return false;
  }

  private applyDefaults(table: TableDef, row: Row): Row {
    const out = { ...row };

    for (const [column, value] of Object.entries(table.defaults ?? {})) {
      if (out[column] == null) out[column] = value;
    }
    for (const column of table.generate ?? []) {
      if (out[column] == null) {
        if (column === "id") out[column] = randomUUID();
        else out[column] = now();
      }
    }

    return out;
  }

  private findUniqueViolation(
    table: TableDef,
    candidate: Row,
    skipIndex = -1,
  ): UniqueConstraint | null {
    for (let c = 0; c < table.unique.length; c++) {
      const constraint = table.unique[c];
      const offending = table.rows.some((existing, index) => {
        if (index === skipIndex) return false;
        if (constraint.partial && !constraint.partial(existing)) return false;
        if (constraint.partial && !constraint.partial(candidate)) return false;

        return constraint.columns.every(
          (col) => existing[col] === candidate[col],
        );
      });

      if (offending) return constraint;
    }

    return null;
  }

  private async handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const url = new URL(String(req.url), "http://localhost");
    const requestTableMatch = url.pathname.match(/^\/rest\/v1\/([^/]+)$/);

    this.requests.push({
      method: req.method ?? "",
      table: requestTableMatch
        ? decodeURIComponent(requestTableMatch[1])
        : null,
      query: url.search,
    });
    const path = url.pathname;

    if (path === "/auth/v1/user" && req.method === "GET") {
      const header = req.headers.authorization || "";
      const token = header.startsWith("Bearer ") ? header.slice(7) : "";
      const forced = this.authUserErrors.get(token);

      if (forced)
        return this.json(res, forced.status, { message: forced.message });
      const user = this.authUsers.get(token);

      if (!user) return this.json(res, 401, { message: "Invalid token" });

      return this.json(res, 200, {
        id: user.id,
        email: user.email,
        aud: "authenticated",
      });
    }

    if (path === "/auth/v1/logout" && req.method === "POST") {
      return this.json(res, 204, null);
    }

    if (path === "/auth/v1/otp" && req.method === "POST") {
      return this.handleOtp(req, res);
    }

    if (path === "/auth/v1/token" && req.method === "POST") {
      return this.handleTokenGrant(
        url.searchParams.get("grant_type") || "",
        req,
        res,
      );
    }

    const adminUserMatch = path.match(/^\/auth\/v1\/admin\/users\/([^/]+)$/);

    if (adminUserMatch && req.method === "GET") {
      const id = decodeURIComponent(adminUserMatch[1]);
      const record = this.adminUsers.get(id);

      if (!record) return this.json(res, 404, { message: "User not found" });

      return this.json(res, 200, { id, user_metadata: record.user_metadata });
    }

    const storageMatch = path.match(
      /^\/storage\/v1\/object\/public\/avatars\/(.+)$/,
    );

    if (storageMatch && req.method === "GET") {
      const object = this.storageObjects.get(
        decodeURIComponent(storageMatch[1]),
      );

      if (!object) return this.json(res, 404, { message: "Object not found" });
      res.statusCode = 200;
      res.setHeader("Content-Type", object.type);
      res.end(object.body);

      return;
    }

    if (
      path.startsWith("/storage/v1/") &&
      (await this.handleStorage(path, req, res))
    )
      return;

    const restMatch = path.match(/^\/rest\/v1\/([^/]+)$/);
    const rpcMatch = path.match(/^\/rest\/v1\/rpc\/([^/]+)$/);

    if (rpcMatch) {
      if (req.method !== "POST")
        return this.json(res, 405, { message: "Method not allowed" });

      return this.handleRpc(decodeURIComponent(rpcMatch[1]), req, res);
    }

    if (!restMatch)
      return this.json(res, 404, { message: `Not found: ${path}` });
    const table = decodeURIComponent(restMatch[1]);

    if (table === "rpc") return this.json(res, 200, {});

    const def = this.tables[table];

    if (!def) return this.json(res, 404, { message: `Unknown table ${table}` });

    if (req.method === "GET") return this.handleSelect(def, url, res);
    if (req.method === "POST")
      return this.handleInsert(def, table, url, req, res);
    if (req.method === "PATCH")
      return this.handleUpdate(def, table, url, req, res);
    if (req.method === "DELETE") return this.handleDelete(def, url, req, res);

    return this.json(res, 405, { message: "Method not allowed" });
  }

  private parseFilters(url: URL): Array<[string, string, string]> {
    // PostgREST filter syntax: ?column=operator.value (operator lives in the
    // value, dot-separated once).
    const reserved = new Set([
      "select",
      "order",
      "limit",
      "offset",
      "on_conflict",
    ]);
    const filters: Array<[string, string, string]> = [];

    for (const [column, rawValue] of url.searchParams.entries()) {
      if (reserved.has(column)) continue;
      const dot = rawValue.indexOf(".");

      if (dot < 0) continue;
      filters.push([column, rawValue.slice(0, dot), rawValue.slice(dot + 1)]);
    }

    return filters;
  }

  // token_upsert_sessions: strict ended_at last-wins, mirroring the migration's
  // conditional upsert and its {upserted, skipped} return value.
  private async handleRpc(
    name: string,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const body = await this.readJsonBody(req);

    if (name === "bump_token_dataset_generation") {
      const row = this.tables.token_dataset_generation.rows[0];

      if (!row)
        return this.json(res, 500, {
          message: "Dataset generation row missing",
        });
      row.generation = Number(row.generation) + 1;
      row.updated_at = new Date().toISOString();

      return this.json(res, 200, row.generation);
    }

    if (name === "token_upsert_account_session_states") {
      const userId = String(body.p_user_id ?? "");
      const states = Array.isArray(body.p_states)
        ? (body.p_states as Row[])
        : [];
      const def = this.tables.token_account_session_states;
      let upserted = 0;

      for (const entry of states) {
        const candidate = this.applyDefaults(def, {
          user_id: userId,
          source: entry.source,
          session_id: entry.session_id,
          model: entry.model,
          bucket_start: entry.bucket_start,
          snapshot_verified_at: entry.snapshot_verified_at,
          input_tokens: entry.input_tokens,
          cached_input_tokens: entry.cached_input_tokens,
          cache_creation_input_tokens: entry.cache_creation_input_tokens,
          output_tokens: entry.output_tokens,
          reasoning_output_tokens: entry.reasoning_output_tokens,
          total_tokens: entry.total_tokens,
          updated_at: new Date().toISOString(),
        });
        const existing = def.rows.find(
          (row) =>
            row.user_id === candidate.user_id &&
            row.source === candidate.source &&
            row.session_id === candidate.session_id,
        );

        if (!existing) {
          def.rows.push(candidate);
          upserted += 1;
          continue;
        }
        if (
          Date.parse(String(candidate.snapshot_verified_at)) >
          Date.parse(String(existing.snapshot_verified_at))
        ) {
          const createdAt = existing.created_at;

          Object.assign(existing, candidate, { created_at: createdAt });
          upserted += 1;
        }
      }

      this.json(res, 200, { upserted, skipped: states.length - upserted });

      return;
    }

    if (name !== "token_upsert_sessions") {
      return this.json(res, 404, { message: `Unknown function ${name}` });
    }

    const userId = String(body.p_user_id ?? "");
    const deviceId = String(body.p_device_id ?? "");
    const sessions = Array.isArray(body.p_sessions)
      ? (body.p_sessions as Row[])
      : [];
    const def = this.tables.token_sessions;
    let upserted = 0;

    for (const entry of sessions) {
      const candidate = this.applyDefaults(def, {
        user_id: userId,
        device_id: deviceId,
        source: entry.source,
        session_id: entry.session_id,
        project_key: entry.project_key ?? null,
        started_at: entry.started_at,
        ended_at: entry.ended_at,
        input_tokens: entry.input_tokens,
        cached_input_tokens: entry.cached_input_tokens,
        cache_creation_input_tokens: entry.cache_creation_input_tokens,
        output_tokens: entry.output_tokens,
        reasoning_output_tokens: entry.reasoning_output_tokens,
        total_tokens: entry.total_tokens,
        billable_total_tokens: entry.billable_total_tokens ?? null,
        credits: entry.credits ?? 0,
        models: entry.models ?? [],
      });
      const existing = def.rows.find(
        (row) =>
          row.user_id === candidate.user_id &&
          row.device_id === candidate.device_id &&
          row.source === candidate.source &&
          row.session_id === candidate.session_id,
      );

      if (!existing) {
        def.rows.push(candidate);
        upserted += 1;
        continue;
      }
      if (String(candidate.ended_at) > String(existing.ended_at)) {
        const createdAt = existing.created_at;

        Object.assign(existing, candidate, { created_at: createdAt });
        upserted += 1;
      }
    }

    this.json(res, 200, { upserted, skipped: sessions.length - upserted });
  }

  private handleSelect(def: TableDef, url: URL, res: ServerResponse): void {
    const filters = this.parseFilters(url);
    let rows = def.rows.filter((row) =>
      filters.every(([col, op, value]) => matchesFilter(row, col, op, value)),
    );

    const order = url.searchParams.get("order");

    if (order) {
      const keys = order.split(",").map((part) => {
        const [col, dir] = part.split(".");

        return { col, dir: dir === "desc" ? -1 : 1 };
      });

      rows = [...rows].sort((a, b) => {
        for (const { col, dir } of keys) {
          const cmp = compareValues(a[col], b[col]);

          if (cmp !== 0) return cmp * dir;
        }

        return 0;
      });
    }

    const offset = url.searchParams.get("offset");
    const limit = url.searchParams.get("limit");

    if (offset != null) rows = rows.slice(Number(offset));
    if (limit != null) rows = rows.slice(0, Number(limit));

    this.json(res, 200, rows);
  }

  private async handleInsert(
    def: TableDef,
    table: string,
    url: URL,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const prefer = String(req.headers.prefer || "");
    const returning = prefer.includes("return=representation");
    const mergeDuplicates = prefer.includes("resolution=merge-duplicates");
    const ignoreDuplicates = prefer.includes("resolution=ignore-duplicates");
    const conflictColumns = (url.searchParams.get("on_conflict") || "")
      .split(",")
      .filter(Boolean);

    let payload: Row[];

    try {
      payload = JSON.parse(await this.readBody(req));
    } catch {
      return this.json(res, 400, { message: "Invalid JSON body" });
    }
    if (!Array.isArray(payload)) payload = [payload];

    if (
      this.conflictInjection &&
      this.conflictInjection.table === table &&
      this.conflictInjection.times > 0
    ) {
      this.conflictInjection.times -= 1;

      return this.json(res, 409, {
        message: 'duplicate key value violates unique constraint "injected"',
        code: "23505",
      });
    }

    const affected: Row[] = [];

    for (const raw of payload) {
      const candidate = this.applyDefaults(def, raw);

      if ((mergeDuplicates || ignoreDuplicates) && conflictColumns.length > 0) {
        const existing = def.rows.find((row) =>
          conflictColumns.every((col) => row[col] === candidate[col]),
        );

        if (existing) {
          if (mergeDuplicates) {
            Object.assign(existing, candidate);
            affected.push(existing);
          }
          continue;
        }
      }
      const violation = this.findUniqueViolation(def, candidate);

      if (violation) {
        return this.json(res, 409, {
          message: `duplicate key value violates unique constraint "${violation.name}"`,
          code: "23505",
        });
      }
      def.rows.push(candidate);
      affected.push(candidate);
    }

    this.json(
      res,
      mergeDuplicates || ignoreDuplicates ? 200 : 201,
      returning ? affected : null,
    );
  }

  private async handleUpdate(
    def: TableDef,
    table: string,
    url: URL,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const prefer = String(req.headers.prefer || "");
    const returning = prefer.includes("return=representation");
    const filters = this.parseFilters(url);
    let patch: Row;

    try {
      patch = JSON.parse(await this.readBody(req));
    } catch {
      return this.json(res, 400, { message: "Invalid JSON body" });
    }

    if (
      this.conflictInjection &&
      this.conflictInjection.table === table &&
      this.conflictInjection.times > 0
    ) {
      this.conflictInjection.times -= 1;

      return this.json(res, 409, {
        message: 'duplicate key value violates unique constraint "injected"',
        code: "23505",
      });
    }

    const updated: Row[] = [];

    for (const row of def.rows) {
      if (
        !filters.every(([col, op, value]) => matchesFilter(row, col, op, value))
      )
        continue;
      Object.assign(row, patch);
      updated.push(row);
    }
    this.json(res, 200, returning ? updated : null);
  }

  // PostgREST refuses an unfiltered DELETE by default; mirror that.
  private handleDelete(
    def: TableDef,
    url: URL,
    req: IncomingMessage,
    res: ServerResponse,
  ): void {
    const prefer = String(req.headers.prefer || "");
    const returning = prefer.includes("return=representation");
    const filters = this.parseFilters(url);

    if (filters.length === 0)
      return this.json(res, 400, { message: "DELETE requires a WHERE clause" });
    const removed = def.rows.filter((row) =>
      filters.every(([col, op, value]) => matchesFilter(row, col, op, value)),
    );

    // In place, so a test holding fake.table(...) keeps seeing live rows.
    for (let index = def.rows.length - 1; index >= 0; index -= 1) {
      if (removed.includes(def.rows[index])) def.rows.splice(index, 1);
    }
    this.json(res, 200, returning ? removed : null);
  }
}
