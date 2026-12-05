import { describe, expect, it } from "vitest";
import { FAQ } from "./home-content";
import { homeJsonLd } from "./structured-data";

describe("homeJsonLd", () => {
  const nodes = homeJsonLd["@graph"] as Record<string, unknown>[];

  it("is the site, the app in it and the FAQ, under one context", () => {
    expect(homeJsonLd["@context"]).toBe("https://schema.org");
    expect(nodes.map((n) => n["@type"])).toEqual(["WebSite", "WebApplication", "FAQPage"]);
  });

  it("describes the app as the travel app it was, on the custom domain, with its case study", () => {
    expect(nodes[1]).toMatchObject({
      "@id": "https://atc.badcodes.dev/#app",
      name: "ATC",
      url: "https://atc.badcodes.dev",
      applicationCategory: "TravelApplication",
      operatingSystem: "Any (web browser)",
      image: "https://atc.badcodes.dev/og.jpg",
      subjectOf: { "@type": "WebPage", url: "https://badcodes.dev/work/atc" },
      author: { "@id": "https://badcodes.dev/#person" },
    });
  });

  it("asks every question the page shows", () => {
    expect((nodes[2].mainEntity as unknown[]).length).toBe(FAQ.length);
  });
});
