import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SheetBody } from "@/components/sheet";
import { AIRPORTS } from "@/lib/airports";
import { ABOUT, FAQ, HOW_IT_WORKS } from "@/lib/home-content";
import { EN_ROUTE_OFFERED, enRouteShortcut } from "@/lib/globe/en-route";
import { CELL_DEG } from "@/lib/region";
import { TIMELAPSE_RATE } from "@/lib/replay";
import { THEMES } from "@/lib/scene/theme";
import { EMERGENCY_SQUAWKS } from "@/lib/squawk";
import { PLAYBACK_DELAY } from "@/lib/tracker";
import Home from "./page";

// The home page as the server renders it: the real page, with no query.
const html = renderToStaticMarkup(await Home({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }));

/** Markup to plain text: scripts dropped, tags dropped, the entities React writes decoded, whitespace collapsed. */
function text(markup: string): string {
  return markup
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, " ")
    // Inline spans run on in the text; every other tag breaks it.
    .replace(/<\/?span\b[^>]*>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

type Node = Record<string, unknown>;

function jsonLdNodes(): Node[] {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(([, body]) => {
    const data = JSON.parse(body) as Node & { "@graph"?: Node[] };
    return data["@graph"] ?? [data];
  });
}

const visible = text(html);
const copy = [...ABOUT, ...HOW_IT_WORKS.flatMap((s) => [s.title, s.body]), ...FAQ.flatMap((f) => [f.question, f.answer])].join(" ");

describe("the home page's server HTML", () => {
  it("edge 1: has exactly one <h1>", () => {
    expect((html.match(/<h1[\s>]/g) ?? []).length).toBe(1);
  });

  it("edge 2: its FAQPage entries equal the visible FAQ, question for question", () => {
    const faq = jsonLdNodes().find((n) => n["@type"] === "FAQPage") as { mainEntity: { name: string; acceptedAnswer: { text: string } }[] } | undefined;
    expect(faq, "no FAQPage node").toBeDefined();
    expect(FAQ.length).toBeGreaterThanOrEqual(4);
    expect(FAQ.length).toBeLessThanOrEqual(6);
    expect(faq!.mainEntity.map((q) => [q.name, q.acceptedAnswer.text])).toEqual(FAQ.map((f) => [f.question, f.answer]));
    for (const { question, answer } of FAQ) {
      expect(visible, `question not shown: ${question}`).toContain(question);
      expect(visible, `answer not shown: ${question}`).toContain(answer);
    }
  });

  it("shows the About and How it works copy, at least 300 words of it", () => {
    for (const p of ABOUT) expect(visible).toContain(p);
    for (const step of HOW_IT_WORKS) expect(visible).toContain(step.body);
    expect(copy.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length).toBeGreaterThanOrEqual(300);
  });

  it("keeps the WebApplication, in a WebSite that is part of badcodes.dev and authored by its Person", () => {
    const nodes = jsonLdNodes();
    const site = nodes.find((n) => n["@type"] === "WebSite");
    const app = nodes.find((n) => n["@type"] === "WebApplication");
    expect(site?.isPartOf).toEqual({ "@id": "https://badcodes.dev/#website" });
    expect(site?.author).toEqual({ "@id": "https://badcodes.dev/#person" });
    expect(app).toMatchObject({ name: "ATC", applicationCategory: "TravelApplication", operatingSystem: "Any (web browser)", isPartOf: { "@id": "https://atc.badcodes.dev/#website" } });
  });

  it("keeps ADS-B and the example address whole on a line", () => {
    expect(html).toContain('<span class="whitespace-nowrap">ADS-B</span>');
    expect(html).toContain('<span class="whitespace-nowrap">?airport=dfw</span>');
  });

  it("links back to badcodes.dev", () => {
    expect(html).toMatch(/<a [^>]*href="https:\/\/badcodes\.dev"[^>]*>Part of badcodes\.dev<\/a>/);
  });

  it("puts the copy in the airport's Sheet, after its traffic, so the map comes first", () => {
    const airport = html.indexOf('aria-label="Airport"');
    const content = html.indexOf("data-sheet-content");
    const about = html.indexOf("data-home-copy");
    expect(airport).toBeGreaterThanOrEqual(0);
    expect(airport < content && content < about).toBe(true);
    // The copy sits beside the Sheet's measured content, not in it: Half is sized from what that holds (sheet.tsx).
    const body = renderToStaticMarkup(<SheetBody after={<p>after</p>}>rows</SheetBody>);
    expect(body).toMatch(/<div data-sheet-content="true"[^>]*>rows<\/div><p>after<\/p><\/div>$/);
  });
});

// Edge 3: each figure and source the copy names, held to the code that makes it true.
describe("the copy's claims", () => {
  it("counts the airports, cameras, themes and squawks the code has", () => {
    expect(copy).toContain(`${AIRPORTS.length} US airports`);
    expect(copy).toContain(`${EN_ROUTE_OFFERED.length} cameras`);
    expect(Object.keys(THEMES)).toEqual(["light", "dark", "satellite"]);
    expect(copy).toContain("light, dark and satellite");
    expect(copy).toContain(EMERGENCY_SQUAWKS.join(", ").replace(/, (\d+)$/, " or $1"));
    expect(copy).toContain(`about ${PLAYBACK_DELAY} seconds`);
    expect(copy).toContain(`10x or ${TIMELAPSE_RATE}x`);
  });

  it("says what the keys, alerts and stored settings do, as the code does", () => {
    expect(EN_ROUTE_OFFERED.map(enRouteShortcut)).toEqual(["1", "2", "3", "4", "5"]);
    expect(copy).toContain("Map, Chase, Cockpit, Side and Top, picked on the Journey card or with the keys 1 to 5");
    const read = (path: string) => readFileSync(path, "utf8");
    expect(read("src/lib/notify.ts")).toContain("pushes back, takes off or lands");
    expect(copy).toContain("pushes back, takes off or lands");
    expect(read("src/lib/graphics.ts")).toContain(`STORAGE_KEY = "atc-graphics"`);
    expect(read("src/lib/notify.ts")).toContain(`KEY = "atc-alerts"`);
    expect(copy).toContain(`a region about ${CELL_DEG} degrees across`);
  });

  it("names the feeds the server actually reads", () => {
    const read = (path: string) => readFileSync(path, "utf8");
    expect(read("src/lib/upstream.ts")).toMatch(/api\.adsb\.lol[\s\S]*opendata\.adsb\.fi/);
    expect(read("src/lib/routes.ts")).toContain("api.adsbdb.com");
    expect(read("src/lib/metar.ts")).toContain("aviationweather.gov");
    expect(read("src/lib/faa-status.ts")).toContain("nasstatus.faa.gov");
    for (const name of ["adsb.lol", "adsb.fi", "adsbdb.com", "aviationweather.gov", "FAA", "OpenStreetMap", "RainViewer", "Planespotters"]) expect(copy).toContain(name);
  });

  it("claims no feature the app does not have", () => {
    expect(copy).not.toMatch(/offline|export|download|account|sign in|log in|\u2014/i);
    expect(copy).not.toContain("plnspttrs");
  });
});
