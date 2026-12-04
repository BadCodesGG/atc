import { describe, expect, it } from "vitest";
import { serializeJsonLd, webApplication } from "./structured-data";

describe("webApplication", () => {
  const app = webApplication({ description: "Every aircraft, live." });

  it("describes the app on the custom domain, by its author", () => {
    expect(app).toEqual({
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: "ATC",
      url: "https://atc.badcodes.dev/",
      description: "Every aircraft, live.",
      author: { "@type": "Person", name: "BadCodes", url: "https://badcodes.dev" },
      applicationCategory: "TravelApplication",
      operatingSystem: "Any (web browser)",
    });
  });
});

describe("serializeJsonLd", () => {
  it("cannot close its script element early", () => {
    const text = serializeJsonLd({ name: "</script><script>alert(1)</script>" });
    expect(text).not.toContain("<");
    expect(JSON.parse(text)).toEqual({ name: "</script><script>alert(1)</script>" });
  });
});
