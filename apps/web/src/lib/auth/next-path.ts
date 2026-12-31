// Post-login redirect target handling. The route guard forwards the original
// path + query (e.g. /device?user_code=XXXX-XXXX) through ?next=; both the
// login page and /auth/callback sanitize it before honoring it.

// The dashboard lives at / and requires login (docs/requirements.md 路由约定,
// 2026-10-24 二次修订): a bare sign-in lands there.
export const DEFAULT_POST_LOGIN_PATH = "/";

export const LOGIN_PATH = "/login";

const MAX_LENGTH = 512;

/**
 * Accepts only same-origin relative paths. Rejects absolute URLs, protocol
 * relatives ("//host"), backslash tricks, control characters, the login page
 * itself (loop) and oversized values. Returns null when the value should be
 * discarded.
 */
export function sanitizeNextPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  for (const character of raw) {
    const codePoint = character.codePointAt(0) ?? 0;

    // WHATWG URL parsing strips TAB/LF/CR anywhere in a URL. Reject every
    // ASCII/C1 control character so "/\t/evil.example" cannot become "//host".
    if (codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f)) {
      return null;
    }
  }
  const candidate = raw.trim().slice(0, MAX_LENGTH);

  if (!candidate.startsWith("/")) return null;
  if (candidate.startsWith("//") || candidate.startsWith("/\\")) return null;
  // URL parsers strip tabs/newlines before deciding whether a value is a
  // protocol-relative URL. Reject control characters instead of letting
  // "/\t/evil.example" become "//evil.example" in the browser.
  if (/[\u0000-\u001f\u007f]/.test(candidate)) return null;

  try {
    const base = "https://token-usage.invalid";
    const parsed = new URL(candidate, base);

    if (parsed.origin !== base) return null;

    const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;

    // Dot segments can canonicalize a same-origin path into "//host". The
    // canonical value is what callers pass to router.replace/new URL, so it
    // must remain unambiguously local as well.
    if (
      !path.startsWith("/") ||
      path.startsWith("//") ||
      path.startsWith("/\\")
    ) {
      return null;
    }
    if (path === LOGIN_PATH || path.startsWith(`${LOGIN_PATH}/`)) {
      return null;
    }

    return path;
  } catch {
    return null;
  }
}

/** Sanitized ?next= or the default destination. */
export function resolvePostLoginPath(raw: unknown): string {
  return sanitizeNextPath(raw) ?? DEFAULT_POST_LOGIN_PATH;
}

/**
 * Appends ?next=<target> to a base path unless the target already is the
 * default post-login destination — there the parameter is redundant (its
 * absence resolves back to "/" on both /login and /auth/callback, see
 * resolvePostLoginPath) and the clean URL reads better. Login bounces and
 * the auth-callback builders share this one rule.
 */
export function urlWithNext(base: string, target: string): string {
  if (target === DEFAULT_POST_LOGIN_PATH) return base;

  return `${base}?next=${encodeURIComponent(target)}`;
}

/** /login bounce URL for a post-login target (bare-domain hits stay clean). */
export function loginPathFor(target: string): string {
  return urlWithNext(LOGIN_PATH, target);
}
