/**
 * The headers every response carries (next.config.ts): a Content-Security-Policy, and the two that go
 * with it. Written out by origin so that adding a third party to the app is a visible change here.
 *
 * - Scripts: 'unsafe-inline', because the App Router puts its bootstrap in inline scripts and a nonce
 *   would make every page dynamic. 'unsafe-eval' only under `next dev`, where React needs it.
 * - frame-ancestors: this site and the portfolio at badcodes.dev, which embeds it (www.badcodes.dev
 *   redirects to the apex, so the apex is the one origin). Not X-Frame-Options, which cannot name an
 *   origin and would block the embed.
 * - Everything the browser itself fetches is named: OpenFreeMap (vector tiles, glyphs), the USGS
 *   satellite imagery, RainViewer (the radar index and its tiles, on a host the index names, always a
 *   rainviewer.com subdomain: radar.ts checks it), Planespotters' photos (on plnspttrs.net; the photo
 *   API is read by our server, /api/photo, since it answers no page of another origin) and AWS Terrain
 *   Tiles (the en-route view's 3D terrain, in connect-src only: MapLibre's workers fetch the tiles and decode the bytes themselves, never through an image). The terrain is named
 *   by the Terrarium path the style requests, so no other S3 bucket, nor another path in that one, is let in
 *   by a request made to it; a path does not hold after a redirect, though (CSP matches only the host of a
 *   redirected request), so it narrows what the app asks for, not where a redirect from that path may go.
 *   adsb.lol, adsb.fi, adsbdb, the FAA, aviationweather.gov and Planespotters' photo API are read by the
 *   server.
 * - MapLibre runs its tile workers from /maplibre (same origin) and may hand them blobs; its canvas
 *   textures and the aircraft icons are data: and blob: images.
 */

import { PORTFOLIO_URL } from "./site";

const OPENFREEMAP = "https://tiles.openfreemap.org";
const USGS = "https://basemap.nationalmap.gov";
const RAINVIEWER = ["https://api.rainviewer.com", "https://*.rainviewer.com"];
/** AWS Terrain Tiles' Terrarium tiles (map-style.ts `terrainSource`), fetched by MapLibre's workers only while an en-route 3D camera is on. */
const TERRAIN_TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/";
const PLANESPOTTERS_IMAGES = ["https://*.plnspttrs.net", "https://*.planespotters.net"];

/** Sites allowed to put the app in a frame. */
export const FRAME_ANCESTORS = ["'self'", PORTFOLIO_URL];

export function contentSecurityPolicy({ dev = false }: { dev?: boolean } = {}): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", OPENFREEMAP, USGS, ...RAINVIEWER, ...PLANESPOTTERS_IMAGES],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", OPENFREEMAP, USGS, ...RAINVIEWER, TERRAIN_TILES],
    "worker-src": ["'self'", "blob:"],
    "frame-ancestors": FRAME_ANCESTORS,
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "object-src": ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");
}

/** The `headers` entry for next.config.ts. */
export function securityHeaders({ dev = false }: { dev?: boolean } = {}): { key: string; value: string }[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy({ dev }) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ];
}
