import { notFound } from "next/navigation";
import InfraCenter from "@/frontend/infrastructure/InfraCenter";
import { sectionFromSlug } from "@/frontend/infrastructure/sections";

export const dynamic = "force-dynamic";

export default async function InfrastructurePage({ params }: { params: Promise<{ section?: string[] }> }) {
  const { section } = await params;
  if (section && section.length > 1) notFound();
  const id = sectionFromSlug(section?.[0]);
  if (!id) notFound();
  return <InfraCenter section={id} />;
}
