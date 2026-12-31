const checks = [
  ["verify", process.env.VERIFY_RESULT],
  ["verify-windows-cli", process.env.VERIFY_WINDOWS_CLI_RESULT],
  ["rust-gate", process.env.RUST_GATE_RESULT],
];

let failed = false;
for (const [job, result] of checks) {
  console.log(`${job}=${result || "missing"}`);
  if (result !== "success") failed = true;
}

if (failed) {
  console.error("deployment gate failed: every required job must succeed");
  process.exitCode = 1;
}
