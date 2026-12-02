import type { PricingCatalogPage } from "./index";

export async function fetchPricingCatalog(params: {
  query?: string;
  limit?: number;
  offset?: number;
}): Promise<PricingCatalogPage> {
  const query = new URLSearchParams({
    q: params.query ?? "",
    limit: String(params.limit ?? 50),
    offset: String(params.offset ?? 0),
  });
  const response = await fetch(`/api/app/pricing?${query}`);

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return (await response.json()) as PricingCatalogPage;
}
