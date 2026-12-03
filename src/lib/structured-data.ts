import { SITE_URL } from "./site";

/**
 * The schema.org description of the app that search engines read from the page's one JSON-LD
 * script. The author is the person the LICENSE names, as BadCodes, at the portfolio.
 */
export function webApplication({ name, description }: { name: string; description: string }) {
  return {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name,
    url: new URL("/", SITE_URL).href,
    description,
    author: { "@type": "Person", name: "BadCodes", url: "https://badcodes.dev" },
    applicationCategory: "TravelApplication",
    operatingSystem: "Any (web browser)",
  };
}

/** JSON for an inline script element: every `<` escaped, so no value can end the element. */
export function jsonLdScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
