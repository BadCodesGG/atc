import { describe, expect, it } from "vitest";
import { jsonLdScript, webApplication } from "./structured-data";

describe("webApplication", () => {
  const app = webApplication({ name: "ATC", description: "Every aircraft, live." });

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

describe("jsonLdScript", () => {
  it("cannot close its script element early", () => {
    const text = jsonLdScript({ name: "</script><script>alert(1)</script>" });
    expect(text).not.toContain("<");
    expect(JSON.parse(text)).toEqual({ name: "</script><script>alert(1)</script>" });
  });
});
