import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import createUser from "../admin/create-user.cjs";

const {
  generateTempPassword,
  loadEnv,
  parseCreateUserArgs,
  parseEnvFile,
  runCreateUser,
  supabaseAuth,
} = createUser;

const PROJECT_URL = "https://project-ref.supabase.co";
const SECRET = "sb_secret_FAKE_for_tests_only_123456";

function jsonResponse(status, body, rawText) {
  const text = rawText !== undefined ? rawText : JSON.stringify(body ?? null);
  return {
    status,
    ok: status >= 200 && status < 300,
    async text() {
      return text;
    },
  };
}

function baseArgs(extra = []) {
  return ["node", "scripts/admin/create-user.cjs", ...extra];
}

test("parseEnvFile handles comments, CRLF, quotes, '=' inside values and empty values", () => {
  const text = [
    "# comment",
    "",
    "  NEXT_PUBLIC_SUPABASE_URL = https://example.supabase.co/  ",
    'SUPABASE_SECRET_KEY="sb_secret_abc=def"',
    "SINGLE='quoted value'",
    "EMPTY=",
    "=no-key",
    "NO_EQUALS_LINE",
  ].join("\r\n");
  const parsed = parseEnvFile(text);
  assert.deepEqual(parsed, {
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co/",
    SUPABASE_SECRET_KEY: "sb_secret_abc=def",
    SINGLE: "quoted value",
    EMPTY: "",
  });
});

test("loadEnv merges env over file without mutating env, strips trailing slash and quotes", () => {
  const env = { NEXT_PUBLIC_SUPABASE_URL: "https://env.supabase.co/" };
  const envCopy = { ...env };
  const files = {
    "E:\\custom\\.env": [
      'NEXT_PUBLIC_SUPABASE_URL="https://file.supabase.co"',
      "SUPABASE_URL=https://legacy-url.supabase.co/",
      'SUPABASE_SERVICE_ROLE_KEY="legacy-service-key"',
    ].join("\n"),
  };
  const existsSync = (p) => Object.prototype.hasOwnProperty.call(files, String(p));
  const readFileSync = (p) => files[String(p)];

  const result = loadEnv({
    argv: baseArgs(["--env-file", "E:\\custom\\.env"]),
    env,
    existsSync,
    readFileSync,
  });
  assert.deepEqual(result, { url: "https://env.supabase.co", secret: "legacy-service-key" });
  assert.deepEqual(env, envCopy, "caller env object must not be mutated");

  // New key names take precedence over legacy names; legacy secret quote-stripped.
  const legacyOnly = loadEnv({
    argv: baseArgs([]),
    env: {
      SUPABASE_URL: "https://legacy.supabase.co//",
      SUPABASE_SECRET_KEY: '"sb_secret_new"',
      SUPABASE_SERVICE_ROLE_KEY: "legacy-secret",
    },
    existsSync: () => false,
    readFileSync: () => "",
    baseDir: "E:\\nonexistent-base",
  });
  assert.deepEqual(legacyOnly, { url: "https://legacy.supabase.co", secret: "sb_secret_new" });
});

test("loadEnv throws descriptive error when URL or secret missing", () => {
  assert.throws(
    () =>
      loadEnv({
        argv: baseArgs([]),
        env: { NEXT_PUBLIC_SUPABASE_URL: PROJECT_URL },
        existsSync: () => false,
        readFileSync: () => "",
        baseDir: "E:\\nonexistent-base",
      }),
    /NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY/,
  );
});

test("generateTempPassword produces 23-char unambiguous tokens and rejects biased bytes", () => {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  assert.equal(alphabet.length, 54);
  for (const ch of ["0", "O", "o", "1", "l", "I"]) {
    assert.ok(!alphabet.includes(ch), `alphabet must not contain ${ch}`);
  }

  const seen = new Set();
  for (let i = 0; i < 300; i += 1) {
    const pw = generateTempPassword();
    assert.match(pw, /^tu-[A-HJ-NP-Za-km-z2-9]{20}$/);
    assert.equal(pw.length, 23);
    seen.add(pw);
  }
  assert.equal(seen.size, 300, "300 random passwords should be distinct");

  // 256 - (256 % 54) = 216; bytes >= 216 must be discarded (rejection sampling).
  const calls = [];
  const queue = Array(20).fill(216); // first 20 bytes all rejected -> forces second draw
  queue.push(0, 53, 54, 215); // 0->'A', 53->'9', 54%54=0->'A', 215%54=53->'9'
  const fakeRandomBytes = (count) => {
    calls.push(count);
    const out = [];
    while (out.length < count) out.push(queue.length ? queue.shift() : 7);
    return Buffer.from(out);
  };
  const deterministic = generateTempPassword(fakeRandomBytes);
  assert.equal(deterministic.length, 23);
  assert.equal(calls.length, 2, "20 rejected bytes must trigger a second draw");
  assert.equal(deterministic.slice(0, 7), "tu-A9A9");
});

test("parseCreateUserArgs enforces mode exclusivity, flag-value pairing and --password-value guard", () => {
  const okInvite = parseCreateUserArgs(baseArgs(["--email", "user@example.com"]));
  assert.deepEqual(okInvite.errors, []);
  assert.equal(okInvite.email, "user@example.com");
  assert.equal(okInvite.usePassword, false);

  const okPw = parseCreateUserArgs(
    baseArgs(["--email", "user@example.com", "--password", "--password-value", "temp-pass-123"]),
  );
  assert.deepEqual(okPw.errors, []);
  assert.equal(okPw.passwordValue, "temp-pass-123");

  const both = parseCreateUserArgs(baseArgs(["--email", "a@b.co", "--password", "--invite"]));
  assert.ok(both.errors.some((m) => /Pick one mode/.test(m)));

  const orphanPwValue = parseCreateUserArgs(
    baseArgs(["--email", "a@b.co", "--password-value", "secret-pw"]),
  );
  assert.ok(
    orphanPwValue.errors.some((m) => /--password-value requires --password/.test(m)),
    "passing --password-value without --password must be rejected instead of sending an invite",
  );

  const flagAsEmail = parseCreateUserArgs(baseArgs(["--email", "--password"]));
  assert.ok(flagAsEmail.errors.some((m) => /Usage:/.test(m)));

  const noEmail = parseCreateUserArgs(baseArgs([]));
  assert.ok(noEmail.errors.some((m) => /Usage:/.test(m)));

  const noPwValue = parseCreateUserArgs(
    baseArgs(["--email", "a@b.co", "--password", "--password-value", "--redirect-to"]),
  );
  assert.ok(noPwValue.errors.length > 0, "--password-value followed by flag must not be accepted");
});

test("supabaseAuth sends apikey + Bearer headers and parses JSON or raw fallback", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    if (calls.length === 1) return jsonResponse(200, { id: "u1" });
    return jsonResponse(400, null, "x".repeat(500));
  };

  const ok = await supabaseAuth(PROJECT_URL, SECRET, "POST", "invite", { email: "a@b.co" }, fakeFetch);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.data, { id: "u1" });
  assert.equal(calls[0].url, `${PROJECT_URL}/auth/v1/invite`);
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.apikey, SECRET);
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${SECRET}`);
  assert.equal(calls[0].init.body, JSON.stringify({ email: "a@b.co" }));

  const bad = await supabaseAuth(PROJECT_URL, SECRET, "POST", "invite", undefined, fakeFetch);
  assert.equal(bad.status, 400);
  assert.equal(bad.data.raw.length, 300, "raw error text truncated to 300 chars");
  assert.equal(calls[1].init.body, undefined, "omitted body stays omitted");
});

test("runCreateUser invite mode posts to /auth/v1/invite and does not touch process.exitCode", async () => {
  const prevExitCode = process.exitCode;
  const calls = [];
  const logs = [];
  const errors = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return jsonResponse(200, { id: "ignored" });
  };

  const code = await runCreateUser({
    argv: baseArgs(["--email", "invitee@example.test", "--redirect-to", "https://dash.example.test/auth/callback"]),
    env: { NEXT_PUBLIC_SUPABASE_URL: PROJECT_URL, SUPABASE_SECRET_KEY: SECRET },
    existsSync: () => false,
    readFileSync: () => "",
    fetchImpl: fakeFetch,
    log: (m) => logs.push(String(m)),
    error: (m) => errors.push(String(m)),
  });

  assert.equal(code, 0);
  assert.equal(errors.length, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${PROJECT_URL}/auth/v1/invite`);
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    email: "invitee@example.test",
    redirect_to: "https://dash.example.test/auth/callback",
  });
  assert.ok(logs.some((l) => l.includes("Invite email sent to invitee@example.test")));
  assert.equal(process.exitCode, prevExitCode);
});

test("runCreateUser refuses --password-value without --password and sends zero requests", async () => {
  let fetchCount = 0;
  const errors = [];
  const code = await runCreateUser({
    argv: baseArgs(["--email", "a@b.co", "--password-value", "should-not-send-invite"]),
    env: { NEXT_PUBLIC_SUPABASE_URL: PROJECT_URL, SUPABASE_SECRET_KEY: SECRET },
    existsSync: () => false,
    fetchImpl: async () => {
      fetchCount += 1;
      return jsonResponse(200, {});
    },
    log: () => {},
    error: (m) => errors.push(String(m)),
  });
  assert.equal(code, 1);
  assert.equal(fetchCount, 0, "must fail before any network call");
  assert.ok(errors.some((m) => /--password-value requires --password/.test(m)));
});

test("runCreateUser password mode posts email_confirm=true with explicit or generated password", async () => {
  const bodies = [];
  const fakeFetch = async (url, init) => {
    bodies.push({ url, body: JSON.parse(init.body) });
    return jsonResponse(200, { id: "user-123" });
  };
  const baseOpts = {
    env: { NEXT_PUBLIC_SUPABASE_URL: PROJECT_URL, SUPABASE_SECRET_KEY: SECRET },
    existsSync: () => false,
    fetchImpl: fakeFetch,
    log: () => {},
    error: () => {},
  };

  const explicitCode = await runCreateUser({
    ...baseOpts,
    argv: baseArgs(["--email", "new@example.test", "--password", "--password-value", "ExplicitPass-123"]),
  });
  assert.equal(explicitCode, 0);
  assert.equal(bodies[0].url, `${PROJECT_URL}/auth/v1/admin/users`);
  assert.deepEqual(bodies[0].body, {
    email: "new@example.test",
    password: "ExplicitPass-123",
    email_confirm: true,
  });

  const genCode = await runCreateUser({
    ...baseOpts,
    argv: baseArgs(["--email", "gen@example.test", "--password"]),
  });
  assert.equal(genCode, 0);
  assert.match(bodies[1].body.password, /^tu-[A-HJ-NP-Za-km-z2-9]{20}$/);
});

test("runCreateUser fails closed (exit 1) on non-200, 200 without id, or missing env", async () => {
  const errors = [];
  const baseOpts = {
    argv: baseArgs(["--email", "a@b.co"]),
    env: { NEXT_PUBLIC_SUPABASE_URL: PROJECT_URL, SUPABASE_SECRET_KEY: SECRET },
    existsSync: () => false,
    log: () => {},
    error: (m) => errors.push(String(m)),
  };

  assert.equal(
    await runCreateUser({ ...baseOpts, fetchImpl: async () => jsonResponse(422, { msg: "already registered" }) }),
    1,
  );

  const pwWithoutId = await runCreateUser({
    ...baseOpts,
    argv: baseArgs(["--email", "a@b.co", "--password"]),
    fetchImpl: async () => jsonResponse(200, {}),
  });
  assert.equal(pwWithoutId, 1);

  const missingEnvCode = await runCreateUser({
    ...baseOpts,
    env: {},
    fetchImpl: async () => jsonResponse(200, {}),
  });
  assert.equal(missingEnvCode, 1);
  assert.ok(errors.some((m) => /SUPABASE_SECRET_KEY/.test(m)));
});

test("requiring create-user.cjs has no side effects (require.main guard)", () => {
  const scriptPath = fileURLToPath(new URL("../admin/create-user.cjs", import.meta.url));
  const result = spawnSync(
    process.execPath,
    ["-e", "const m = require(process.argv[1]); if (typeof m.runCreateUser !== 'function') process.exit(2);", scriptPath],
    { encoding: "utf8", timeout: 10_000 },
  );
  assert.equal(result.status, 0, `stderr: ${result.stderr}`);
  assert.equal(result.stdout, "");
});
