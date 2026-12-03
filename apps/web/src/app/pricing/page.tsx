import type { Metadata } from "next";

import { AppShell } from "@/components/app-shell";
import { PricingClient } from "@/components/pricing/pricing-client";
import { createPageMetadata, resolveRequestLocale } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await resolveRequestLocale();

  return createPageMetadata({
    key: "pricing",
    path: "/pricing",
    locale,
  });
}

export default function PricingPage() {
  return (
    <AppShell>
      <PricingClient />
    </AppShell>
  );
}
