import type { MetadataRoute } from "next";
import { configuredSiteOrigin } from "@/lib/siteConfig";

export default function robots(): MetadataRoute.Robots {
  const origin = configuredSiteOrigin();
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/dashboard", "/api/", "/login", "/reset-password", "/ops-status"] },
    ...(origin ? { sitemap: `${origin}/sitemap.xml` } : {}),
  };
}
