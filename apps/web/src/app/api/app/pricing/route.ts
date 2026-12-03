import type { NextRequest } from "next/server";

import { requireAppSession } from "@/lib/api/app-session";
import { listPricingCatalog } from "@/lib/pricing";

export async function GET(request: NextRequest) {
  const session = await requireAppSession();

  if ("response" in session) return session.response;

  const { searchParams } = request.nextUrl;
  const payload = listPricingCatalog({
    query: searchParams.get("q") || "",
    limit: Number(searchParams.get("limit") || 50),
    offset: Number(searchParams.get("offset") || 0),
  });

  return Response.json(payload, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
