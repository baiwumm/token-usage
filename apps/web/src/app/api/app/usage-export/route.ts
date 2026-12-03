import type { NextRequest } from "next/server";

import { requireAppSession } from "@/lib/api/app-session";
import { usageExportResponseForUser } from "@/lib/api/usage-export";

export async function GET(request: NextRequest) {
  const session = await requireAppSession();

  if ("response" in session) return session.response;

  return usageExportResponseForUser(
    session.userId,
    request.nextUrl.searchParams,
  );
}
