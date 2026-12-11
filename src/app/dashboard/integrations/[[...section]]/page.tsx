import { notFound } from "next/navigation";
import IntegrationStudio from "@/frontend/integrations/IntegrationStudio";
import { SECTION_IDS } from "@/frontend/integrations/sections";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage({ params }: { params: Promise<{ section?: string[] }> }) {
  const { section } = await params;
  const id = section?.[0] ?? "overview";
  if ((section && section.length > 1) || section?.[0] === "overview" || !SECTION_IDS.includes(id)) notFound();
  return <IntegrationStudio section={id} />;
}
