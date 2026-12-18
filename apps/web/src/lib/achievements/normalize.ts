// Achievement identity keys — dependency-free so the read-only calibration
// script can import the same normalization through Node's type stripping.
//
// Raw model strings drift across collectors (casing, router/provider prefixes,
// promotional free suffixes, dated snapshots). The achievements count distinct
// models, so normalize only at the achievement layer; the database, dashboard
// groupings and pricing keep their own conventions.

const PLACEHOLDER_MODELS = new Set([
  "unknown",
  "auto",
  "custom_model",
  "summary",
  "title",
]);

/** Canonical model identity for `polyglot` / `model_symphony`, or null to skip. */
export function achievementModelKey(model: unknown): string | null {
  let key = String(model ?? "")
    .trim()
    .toLowerCase();

  if (!key) return null;
  const slash = key.lastIndexOf("/");

  if (slash >= 0) key = key.slice(slash + 1);
  key = key.replace(/:free$/, "").replace(/-free$/, "");
  key = key.replace(/-\d{4}$/, "");
  key = key.replace(/-?v(\d+)-(\d+)/g, "-v$1.$2");
  key = key.replace(/^sn-/, "").trim();

  return key && !PLACEHOLDER_MODELS.has(key) ? key : null;
}

const TRANSIENT_PROJECT_KEY =
  /^(?:draft-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for UUID / `draft-<uuid>` scratch project keys that are not real projects. */
export function isTransientProjectKey(projectKey: unknown): boolean {
  return TRANSIENT_PROJECT_KEY.test(String(projectKey ?? "").trim());
}
