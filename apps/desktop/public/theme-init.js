// Three-state theming (跟随系统 → 浅色 → 深色, persisted by D4). Runs
// before paint and reads the same storage key as lib/preferences.ts, so
// the first frame already matches the chosen mode (no flash).
//
// Kept as a static file (not inline in index.html) so the Tauri CSP can
// stay `script-src 'self'` — no app-side inline scripts (T1.3, audit
// 2026-12-01).
(function () {
  var prefersDark = matchMedia("(prefers-color-scheme: dark)").matches;
  var dark = prefersDark;

  try {
    var raw = localStorage.getItem("tokenusage.desktop.preferences");
    var mode = raw ? JSON.parse(raw).theme : "system";

    if (mode === "dark") dark = true;
    else if (mode === "light") dark = false;
  } catch (error) {
    // Corrupt storage falls back to the OS preference.
  }
  document.documentElement.classList.toggle("dark", dark);
})();
