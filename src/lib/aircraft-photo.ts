import { readHex } from "./hex";

/**
 * An aircraft's photo, from Planespotters.net's free photo API (https://www.planespotters.net/photo/api).
 * Its terms shape everything here:
 *
 * - The server asks the API (photo-source.ts, through our /api/photo/<hex>), naming itself with a User-Agent
 *   that carries a contact URL, as the terms ask of a server. The browser could not ask it: the API answers
 *   a cross-origin page without the CORS header, so every card logged an error and showed no photo (#28).
 * - The image and the photo's page are the API's URLs, unchanged, and the browser loads the image straight
 *   from Planespotters' CDN: the terms allow no proxying or rewriting of a URL, and want the image fetched by
 *   the browser that shows it. They allow a site's own backend to call the API and pass the results to its
 *   own page; offering the data to anyone else is not allowed, so the route sends no CORS header (no other
 *   site's page can read it) and answers just the five fields the card shows.
 * - Each photo shows the photographer's name as text beside it, and the picture links to the photo's
 *   page (the API's `link`, unchanged, without `nofollow`).
 * - The JSON may be cached for up to 24 hours: the server keeps it six, the CDN up to seven more (six and an
 *   hour stale), the browser one, and the page six in memory: about 20 at the most.
 * - Use stays within reasonable limits: one request per aircraft looked at, per server instance, capped
 *   (photo-source.ts); none for a fixture.
 */

const ENDPOINT = "https://api.planespotters.net/pub/photos/hex";
/** How long an answer is kept, ms: a quarter of the 24 hours the terms allow. */
export const KEEP_MS = 6 * 3_600_000;
/** How long a failed request is remembered, ms, so a refusing API is not asked again at once. */
export const RETRY_MS = 5 * 60_000;

export interface AircraftPhoto {
  /** The image, from Planespotters' CDN: used unchanged. */
  src: string;
  width: number;
  height: number;
  /** The photo's page on Planespotters.net, which the picture links to: used unchanged. */
  link: string;
  photographer: string;
}

/** The API's URL for the aircraft with this hex, or null when it is not one (nothing else reaches a URL). */
export function photoEndpoint(hex: string): string | null {
  const clean = readHex(hex);
  return clean ? `${ENDPOINT}/${clean}` : null;
}

/** Our route's address for the aircraft with this hex (its one spelling, lower case), or null when it is not one. */
export function photoRoute(hex: string): string | null {
  const clean = readHex(hex);
  return clean ? `/api/photo/${clean}` : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The URL when it is https on exactly this host (or a subdomain of the registered one), else null. */
function onHost(value: unknown, allowed: (host: string) => boolean): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && allowed(url.hostname) ? value : null;
  } catch {
    return null;
  }
}

const within = (domain: string) => (host: string) => host === domain || host.endsWith(`.${domain}`);
/** The photo's page is on planespotters.net; the images come from its CDN, t.plnspttrs.net (as the API answered on 2026-10-01). */
const isPage = within("planespotters.net");
const isImage = (host: string) => isPage(host) || within("plnspttrs.net")(host);

const positive = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/**
 * The photo when it can be shown as the terms require (a photographer to credit, an image and a page on
 * Planespotters' own hosts over https) and has a size; else null.
 */
function showablePhoto(src: unknown, width: unknown, height: unknown, link: unknown, photographer: unknown): AircraftPhoto | null {
  const name = typeof photographer === "string" ? photographer.trim() : "";
  const page = onHost(link, isPage);
  const image = onHost(src, isImage);
  const w = positive(width);
  const h = positive(height);
  return name && page && image && w && h ? { src: image, width: w, height: h, link: page, photographer: name } : null;
}

/** The first photo of an API answer, or null when there is none or it cannot be shown as the terms require. */
export function parsePhoto(json: unknown): AircraftPhoto | null {
  if (!isRecord(json) || !Array.isArray(json.photos)) return null;
  const photo: unknown = json.photos[0];
  if (!isRecord(photo)) return null;
  const image = [photo.thumbnail_large, photo.thumbnail].find((t) => isRecord(t) && onHost(t.src, isImage));
  if (!isRecord(image)) return null;
  const size = isRecord(image.size) ? image.size : {};
  return showablePhoto(image.src, size.width, size.height, photo.link, photo.photographer);
}

/**
 * What the page takes from our route's answer: the photo (checked again against the same hosts, so nothing
 * but Planespotters' own URLs ever reaches the card), or null for none. Throws for an answer that says the
 * photo could not be had now (`unavailable`), or that is not one of ours, so the cache asks again soon.
 */
export function readPhotoAnswer(json: unknown): AircraftPhoto | null {
  if (!isRecord(json) || !("photo" in json) || json.unavailable === true) throw new Error("photo unavailable");
  const p = json.photo;
  if (!isRecord(p)) return null;
  return showablePhoto(p.src, p.width, p.height, p.link, p.photographer);
}

/**
 * Whether the page asks for photos at all: always, except on a fixture, whose checks must not depend
 * on a third party's answer (`&photos=1` brings them back, for looking at the card with one).
 */
export function photosEnabled(search: string): boolean {
  const params = new URLSearchParams(search);
  return !params.has("fixture") || params.has("photos");
}

interface Entry {
  photo: Promise<AircraftPhoto | null>;
  /** The clock time after which it is asked again. */
  until: number;
}

/** What was asked: the answer's JSON, or a throw for anything but a 200 with JSON. */
export type PhotoFetch = (url: string) => Promise<unknown>;

export interface PhotoCacheOptions {
  /** The URL asked for a hex (photoEndpoint on the server, photoRoute in the page); null for a value that is not one. */
  url: (hex: string) => string | null;
  /** The photo in an answer (parsePhoto for the API's, readPhotoAnswer for our route's); a throw counts as a failure. */
  parse: (json: unknown) => AircraftPhoto | null;
  now?: () => number;
  /** The most aircraft kept; past it the one asked longest ago goes. */
  maxEntries?: number;
}

/** The photos asked for so far, by hex: one request each, kept for six hours, a failure for five minutes. */
export class PhotoCache {
  private readonly entries = new Map<string, Entry>();
  private readonly url: PhotoCacheOptions["url"];
  private readonly parse: PhotoCacheOptions["parse"];
  private readonly now: () => number;
  private readonly maxEntries: number;

  constructor(
    private readonly fetchJson: PhotoFetch,
    { url, parse, now = Date.now, maxEntries = 1_000 }: PhotoCacheOptions,
  ) {
    this.url = url;
    this.parse = parse;
    this.now = now;
    this.maxEntries = maxEntries;
  }

  /** How many aircraft are kept. */
  get size(): number {
    return this.entries.size;
  }

  /** Whether the aircraft has an answer kept now (a request in flight counts), so asking costs no request. */
  holds(hex: string): boolean {
    const clean = readHex(hex);
    const have = clean ? this.entries.get(clean) : undefined;
    return !!have && have.until > this.now();
  }

  /** The aircraft's photo, or null when it has none, the request failed, or `hex` is not an address. */
  get(hex: string): Promise<AircraftPhoto | null> {
    return this.ask(hex).catch(() => null);
  }

  /** As get, but a failure (now or within the last five minutes) rejects rather than reading as no photo. */
  ask(hex: string): Promise<AircraftPhoto | null> {
    const clean = readHex(hex);
    const url = clean ? this.url(clean) : null;
    if (!clean || !url) return Promise.resolve(null);
    const have = this.entries.get(clean);
    if (have && have.until > this.now()) return have.photo;
    this.entries.delete(clean);
    while (this.entries.size >= this.maxEntries) this.entries.delete(this.entries.keys().next().value!);
    const entry: Entry = { photo: Promise.resolve().then(() => this.fetchJson(url)).then(this.parse), until: this.now() + KEEP_MS };
    // A refusal or an outage is asked again soon rather than kept for hours.
    entry.photo.catch(() => {
      entry.until = this.now() + RETRY_MS;
    });
    this.entries.set(clean, entry);
    return entry.photo;
  }
}

/** The page's own cache, asking our route (never Planespotters itself: the API answers no browser of another origin). */
export const photos = new PhotoCache(
  async (url) => {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`photo route ${res.status}`);
    return res.json();
  },
  { url: photoRoute, parse: readPhotoAnswer },
);
