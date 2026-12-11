import "server-only";

import { canonicalSiteUrl } from "@/lib/siteConfig";

export function getCanonicalSiteUrl() {
  return canonicalSiteUrl();
}

export function buildCanonicalUrl(path: string) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${getCanonicalSiteUrl()}${normalizedPath}`;
}
