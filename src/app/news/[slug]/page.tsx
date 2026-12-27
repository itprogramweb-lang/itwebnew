import type { Metadata } from "next";
import { getNewsBySlug } from "@/lib/supabase/queries";
import { canonicalSiteUrl } from "@/lib/siteConfig";
import NewsDetailPage from "@/frontend/public/news/NewsDetailPage";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const routeParams = await params;
  const news = await getNewsBySlug(routeParams.slug).catch(() => null);

  if (!news) return { title: "ไม่พบข่าว" };

  return {
    title: news.title,
    description: news.excerpt ?? undefined,
    openGraph: {
      title: news.title,
      description: news.excerpt ?? undefined,
      // Page data carries root-relative media links; social previews need an absolute URL on the canonical site.
      images: news.image_url ? [{ url: new URL(news.image_url, canonicalSiteUrl()).toString() }] : [],
      type: "article",
    },
  };
}

export default async function Page({ params }: Props) {
  return <NewsDetailPage params={await params} />;
}