import { afterEach, describe, expect, it, vi } from "vitest";
// next/font only exists inside the Next build; the layout needs it to load.
vi.mock("next/font/google", () => {
  const font = () => ({ variable: "" });
  return { Albert_Sans: font, IBM_Plex_Mono: font, IBM_Plex_Sans_Condensed: font, Instrument_Sans: font };
});

import { renderToStaticMarkup } from "react-dom/server";
import nextConfig from "../../next.config";
import { FAQ } from "@/lib/home-content";
import { GET as indexNowKey } from "./indexnow/[key]/route";
import RootLayout, { metadata } from "./layout";
import { GET as llmsFullRoute } from "./llms-full.txt/route";
import { GET as llmsRoute } from "./llms.txt/route";
import Home from "./page";
import robots from "./robots";
import sitemap from "./sitemap";

const AI_BOTS = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Perplexity-User", "Google-Extended", "Applebot-Extended", "CCBot"];

describe("robots.txt", () => {
  it("edge 4: allows every crawler and all 11 AI bots, each closed only to the IndexNow rewrite target", () => {
    const rules = [robots().rules].flat();
    expect(rules.map((group) => group.userAgent)).toEqual(["*", ...AI_BOTS]);
    for (const group of rules) {
      expect(group.allow).toBe("/");
      // The API routes stay open: a rendering crawler fetches what the page draws from.
      expect(group.disallow).toEqual(["/indexnow/"]);
    }
  });

  it("points at the sitemap on the custom domain", () => {
    expect(robots().sitemap).toBe("https://atc.badcodes.dev/sitemap.xml");
  });
});

describe("sitemap.xml", () => {
  it("lists the one page, as its canonical link names it", () => {
    expect(metadata.alternates?.canonical).toBe("/");
    const canonical = new URL(String(metadata.alternates?.canonical), metadata.metadataBase!).href;
    expect(sitemap().map((entry) => entry.url)).toEqual([canonical]);
    expect(canonical).toBe("https://atc.badcodes.dev/");
  });
});

describe("JSON-LD", () => {
  it("is not in the layout, so a 404 carries no FAQPage", () => {
    const html = renderToStaticMarkup(RootLayout({ children: null, params: Promise.resolve({}) }));
    expect(html).not.toContain("application/ld+json");
  });

  it("is one graph on the home page, its WebApplication on the canonical URL with the page's description", async () => {
    const html = renderToStaticMarkup(await Home({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }));
    const scripts = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)];
    expect(scripts).toHaveLength(1);
    const nodes = JSON.parse(scripts[0][1])["@graph"] as Record<string, unknown>[];
    expect(nodes.map((n) => n["@type"])).toEqual(["WebSite", "WebApplication", "FAQPage"]);
    const app = nodes[1];
    expect(app.name).toBe(metadata.openGraph?.siteName);
    expect(new URL(String(app.url)).href).toBe(new URL(String(metadata.alternates?.canonical), metadata.metadataBase!).href);
    expect(app.description).toBe(metadata.description);
  });
});

describe("noindex", () => {
  const noindexRules = async () =>
    ((await nextConfig.headers?.()) ?? []).filter((rule) => rule.headers.some((h) => h.key === "X-Robots-Tag" && h.value === "noindex"));

  it("keeps the API answers out of search results without blocking them", async () => {
    const api = (await noindexRules()).find((rule) => rule.source === "/api/:path*");
    expect(api).toBeDefined();
    expect(api!.has ?? []).toEqual([]);
    expect(api!.missing ?? []).toEqual([]);
  });

  it("is sent on every host except the custom domain", async () => {
    const hosts = (await noindexRules()).find((rule) => rule.source === "/:path*");
    expect(hosts?.missing).toEqual([{ type: "host", value: "atc.badcodes.dev" }]);
    expect(hosts?.has ?? []).toEqual([]);
  });
});

describe("IndexNow", () => {
  const KEY = "0123456789abcdef0123456789abcdef";
  const ask = (key: string) => indexNowKey(new Request("http://localhost/"), { params: Promise.resolve({ key }) });
  afterEach(() => vi.unstubAllEnvs());

  it("edge 6: serves the key at its own path only", async () => {
    vi.stubEnv("INDEXNOW_KEY", KEY);
    expect((await ask("not-the-key-at-all")).status).toBe(404);
    const ok = await ask(KEY);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe(KEY);
  });

  it("edge 6: is a 404 while INDEXNOW_KEY is unset or empty", async () => {
    vi.stubEnv("INDEXNOW_KEY", undefined);
    expect((await ask(KEY)).status).toBe(404);
    vi.stubEnv("INDEXNOW_KEY", "");
    expect((await ask(KEY)).status).toBe(404);
    expect((await ask("")).status).toBe(404);
  });

  it("rewrites /<key>.txt to the key route after the app's own routes, so /llms-full.txt keeps its route", async () => {
    const rewrites = await nextConfig.rewrites?.();
    // A flat list is afterFiles: checked once the filesystem and app routes have had their turn.
    expect(rewrites).toEqual([{ source: "/:key([A-Za-z0-9-]{8,128}).txt", destination: "/indexnow/:key" }]);
    expect(/^[A-Za-z0-9-]{8,128}$/.test("llms-full"), "llms-full matches the key's pattern: only route order keeps it").toBe(true);
  });
});

describe("llms.txt", () => {
  it("follows llmstxt.org and links the full text and the case study", async () => {
    const res = await llmsRoute();
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    const body = await res.text();
    expect(body.startsWith("# ATC\n\n> ")).toBe(true);
    expect(body).toContain("(https://atc.badcodes.dev/llms-full.txt)");
    expect(body).toContain("(https://badcodes.dev/work/atc)");
  });

  it("llms-full.txt carries the FAQ the page shows", async () => {
    const body = await (await llmsFullRoute()).text();
    expect(body.startsWith("# ATC\n\n> ")).toBe(true);
    for (const { question, answer } of FAQ) {
      expect(body).toContain(`### ${question}`);
      expect(body).toContain(answer);
    }
    expect(body).not.toContain("\u2014");
    expect(body).not.toContain("plnspttrs");
  });
});
