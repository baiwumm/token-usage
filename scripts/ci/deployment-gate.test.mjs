import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../../", import.meta.url));
const gateScript = "scripts/ci/deployment-gate.mjs";

function runGate(results) {
  return spawnSync(process.execPath, [gateScript], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      VERIFY_RESULT: results.verify,
      VERIFY_WINDOWS_CLI_RESULT: results.verifyWindowsCli,
      RUST_GATE_RESULT: results.rustGate,
    },
  });
}

test("deployment gate passes only when every upstream job succeeds", () => {
  const passed = runGate({
    verify: "success",
    verifyWindowsCli: "success",
    rustGate: "success",
  });
  assert.equal(passed.status, 0, passed.stderr);
  assert.match(passed.stdout, /verify=success/);
  assert.match(passed.stdout, /verify-windows-cli=success/);
  assert.match(passed.stdout, /rust-gate=success/);

  for (const failedJob of ["verify", "verifyWindowsCli", "rustGate"]) {
    const failed = runGate({
      verify: "success",
      verifyWindowsCli: "success",
      rustGate: "success",
      [failedJob]: "failure",
    });
    assert.equal(failed.status, 1, `${failedJob} failure must fail the gate`);
  }
});

test("deployment gate fails closed for skipped, cancelled, or missing jobs", () => {
  for (const result of ["skipped", "cancelled", "missing", ""]) {
    const run = runGate({
      verify: "success",
      verifyWindowsCli: result,
      rustGate: "success",
    });
    assert.equal(run.status, 1, `${result || "empty"} must fail the gate`);
  }
});

test("CI workflow exposes one stable gate after all platform jobs", () => {
  const workflow = readFileSync(`${root}.github/workflows/ci.yml`, "utf8");
  const gate = workflow.match(/\n  deployment-gate:\n([\s\S]*)$/)?.[1];
  assert.ok(gate, "deployment-gate job is missing");
  assert.match(gate, /needs:\s*\[verify,\s*verify-windows-cli,\s*rust-gate\]/);
  assert.match(gate, /if:\s*\$\{\{\s*always\(\)\s*\}\}/);
  assert.match(gate, /VERIFY_RESULT:\s*\$\{\{\s*needs\.verify\.result\s*\}\}/);
  assert.match(gate, /VERIFY_WINDOWS_CLI_RESULT:\s*\$\{\{\s*needs\['verify-windows-cli'\]\.result\s*\}\}/);
  assert.match(gate, /RUST_GATE_RESULT:\s*\$\{\{\s*needs\.rust-gate\.result\s*\}\}/);
  assert.match(gate, /node scripts\/ci\/deployment-gate\.mjs/);
});
