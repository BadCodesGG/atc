import { faqPage, graph, siteNode, webApplication } from "./seo-kit";
import { FAQ } from "./home-content";
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "./site";

/**
 * The home page's one JSON-LD graph: the atc.badcodes.dev WebSite (part of badcodes.dev and authored by its Person,
 * both ids defined on badcodes.dev), the app in it, and the FAQ its Sheet shows. On the page, not the layout, so a
 * 404 carries no FAQPage.
 */
export const homeJsonLd = graph(
  siteNode({ url: SITE_URL, name: SITE_NAME, description: SITE_DESCRIPTION }),
  webApplication({
    url: SITE_URL,
    name: SITE_NAME,
    description: SITE_DESCRIPTION,
    applicationCategory: "TravelApplication",
    operatingSystem: "Any (web browser)",
    image: `${SITE_URL}/og.jpg`,
    subjectOf: { "@type": "WebPage", url: "https://badcodes.dev/work/atc" },
  }),
  faqPage(FAQ),
);
