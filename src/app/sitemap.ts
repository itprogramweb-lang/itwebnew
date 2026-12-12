import type { MetadataRoute } from "next";
import { configuredSiteOrigin } from "@/lib/siteConfig";

const PUBLIC_PATHS = [
  "/", "/about", "/about/contact", "/about/facilities", "/about/staff", "/apply", "/news", "/programs/bachelor",
  "/programs/master", "/students/complaint", "/students/feedback", "/students/loan", "/students/registrar",
  "/students/registration", "/students/welfare", "/works/students", "/works/students/competition",
  "/works/students/course", "/works/students/final-projects", "/works/teachers",
];

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = configuredSiteOrigin();
  return origin ? PUBLIC_PATHS.map((path) => ({ url: `${origin}${path}` })) : [];
}
