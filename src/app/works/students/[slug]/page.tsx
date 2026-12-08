import type { Metadata } from "next";
import { getStudentWorkBySlug } from "@/lib/supabase/queries";
import StudentWorkDetailPage from "@/frontend/public/works/StudentWorkDetailPage";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const routeParams = await params;
  const work = await getStudentWorkBySlug(routeParams.slug).catch(() => null);
  if (!work) return { title: "ไม่พบผลงาน" };
  return {
    title: work.title,
    description: work.description ?? undefined,
  };
}

export default async function Page({ params }: Props) {
  return <StudentWorkDetailPage params={await params} />;
}
