// Public badge endpoint (docs/badge.md §2): query-parameter driven SVG for
// READMEs and profile pages. Service-role reads only (zero browser Supabase);
// the token is a plaintext public identifier (2026-11-13) and is never echoed
// back. Business failures degrade to the fixed fallback card with no-store, so
// an embedded badge never renders as a broken image (§2.3).
//
// Query parameters are overrides: an absent style/theme/range/project falls
// back to the badge row's stored defaults, which is what lets the operator
// restyle a badge without touching the README.

import { NextResponse } from "next/server";

import {
  findBadgeOwner,
  loadBadgeData,
  normalizeBadgeProject,
} from "@/lib/badge/data";
import { parseBadgeParams } from "@/lib/badge/params";
import { renderBadgeSvg, renderFallbackBadge } from "@/lib/badge/render";
import { withPublicEtag } from "@/lib/api/negotiation-cache";

export const dynamic = "force-dynamic";

const SVG_CONTENT_TYPE = "image/svg+xml; charset=utf-8";

function svgResponse(svg: string, cacheControl: string): NextResponse {
  return new NextResponse(svg, {
    status: 200,
    headers: {
      "Content-Type": SVG_CONTENT_TYPE,
      "Cache-Control": cacheControl,
    },
  });
}

function fallback(message: string): NextResponse {
  return svgResponse(renderFallbackBadge(message), "no-store");
}

function jsonError(status: number, error: string): NextResponse {
  return NextResponse.json(
    { error },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET(request: Request) {
  const params = parseBadgeParams(new URL(request.url).searchParams);

  if (!params.ok) return fallback("bad request");

  try {
    const owner = await findBadgeOwner(params.token);

    if (!owner) return fallback("badge unavailable");

    // §2.1: query override > row default > renderer default.
    const requested = params.project ?? owner.badge.project;
    let project: string | null = null;

    // §4.2 allowlist before the enabled flag (golden-pinned precedence): a
    // non-allowlisted repo reads "unknown project" whether or not the badge
    // is currently disabled. Exact match after normalization on both sides.
    if (requested) {
      project = normalizeBadgeProject(requested);
      if (!project || !owner.allowedProjects.includes(project)) {
        return fallback("unknown project");
      }
    }

    if (!owner.enabled) return fallback("badge disabled");

    const data = await loadBadgeData(
      owner.userId,
      { displayName: owner.displayName, timezone: owner.timezone },
      project ? "repo" : "user",
      project,
      params.range ?? owner.badge.range,
    );

    return withPublicEtag(
      request,
      svgResponse(
        renderBadgeSvg(data, {
          style: params.style ?? owner.badge.style,
          theme: params.theme ?? owner.badge.theme,
        }),
        "no-cache",
      ),
      "no-cache",
    );
  } catch (error) {
    // §2.2: unexpected failures answer a generic envelope; details stay in
    // the server log.
    // eslint-disable-next-line no-console
    console.error(error);

    return jsonError(500, "Internal Server Error");
  }
}

export async function POST() {
  return jsonError(405, "Method not allowed");
}

export async function PUT() {
  return jsonError(405, "Method not allowed");
}

export async function DELETE() {
  return jsonError(405, "Method not allowed");
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: { Allow: "GET, OPTIONS", "Cache-Control": "no-store" },
  });
}
