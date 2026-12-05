import type { MetadataRoute } from "next";
import { robotsWithAiCrawlers } from "@/lib/seo-kit";
import { SITE_URL } from "@/lib/site";

/**
 * Every crawler may read the page, and every AI crawler is named only to allow it (owner decision, 2026-12-05). The
 * API routes stay open on purpose: the page draws its traffic, weather and status from them in the browser, so a
 * crawler that renders it needs them too. /indexnow/ is the rewrite target behind /<key>.txt, closed to all.
 */
export default function robots(): MetadataRoute.Robots {
  return robotsWithAiCrawlers({ siteUrl: SITE_URL, disallow: ["/indexnow/"] });
}
