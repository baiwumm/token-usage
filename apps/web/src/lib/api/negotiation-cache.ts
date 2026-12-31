import { sha256Hex } from "@/lib/device-codes";

/**
 * Public/read-only responses are never browser-cached without revalidation.
 * A strong ETag lets a repeat GET receive a body-less 304 when the rendered
 * bytes are unchanged, including after a demo reset with identical aggregates.
 */
export async function withPublicEtag(
  request: Request,
  response: Response,
  cacheControl: string,
): Promise<Response> {
  if (response.status !== 200) return response;

  const body = await response.text();
  const etag = `"${sha256Hex(body).slice(0, 32)}"`;
  const headers = new Headers(response.headers);

  headers.set("Cache-Control", cacheControl);
  headers.set("ETag", etag);

  const ifNoneMatch = request.headers.get("if-none-match");
  const matches =
    ifNoneMatch?.split(",").some((candidate) => {
      const value = candidate.trim();

      return value === "*" || value.replace(/^W\//, "") === etag;
    }) ?? false;

  if (matches) return new Response(null, { status: 304, headers });

  return new Response(body, { status: 200, headers });
}
