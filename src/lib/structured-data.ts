import { AUTHOR_NAME, PORTFOLIO_URL, SITE_NAME, SITE_URL } from "./site";

/**
 * The schema.org description of the app that search engines read from the page's one JSON-LD
 * script. The author is the person the LICENSE names, as BadCodes, at the portfolio.
 */
export function webApplication({ description }: { description: string }) {
  return {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: SITE_NAME,
    url: new URL("/", SITE_URL).href,
    description,
    author: { "@type": "Person", name: AUTHOR_NAME, url: PORTFOLIO_URL },
    applicationCategory: "TravelApplication",
    operatingSystem: "Any (web browser)",
  };
}

/** JSON for an inline script element: every `<` escaped, so no value can end the element. */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
