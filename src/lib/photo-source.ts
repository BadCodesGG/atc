import { type AircraftPhoto, parsePhoto, PhotoCache, photoEndpoint, type PhotoFetch } from "./aircraft-photo";
import { SITE_URL } from "./site";

/**
 * The server's reads of Planespotters' photo API, for /api/photo/<hex> (aircraft-photo.ts has the terms). One
 * request per aircraft per instance, kept six hours (a failure five minutes), and a cap on the aircraft it
 * asks about that it does not hold yet: the hex comes from the caller, and without a cap a loop of fresh
 * hexes would spend Planespotters' patience ("sustained or bursty traffic may be throttled or blocked") for
 * every reader. The CDN in front holds each answer too, so the cap is met only by hexes nobody asked lately.
 */

/** The API asks a server to name itself with a contact URL or email; a bare library default is refused (403). */
export const PHOTO_USER_AGENT = `atc/0.1 (+${SITE_URL})`;

/** The most new aircraft asked about in a burst, and the rate that is earned back, per second. */
export const PHOTO_BURST = 20;
export const PHOTO_PER_S = 2;
/** How long one request may take before it counts as a failure, ms. */
const TIMEOUT_MS = 8_000;

/** What the route answers: the photo (null for none), the API failed or refused, or the cap is spent. */
export type PhotoRead = { kind: "answer"; photo: AircraftPhoto | null } | { kind: "unavailable" } | { kind: "busy"; retryAfterS: number };

export const fetchPhotoJson: PhotoFetch = async (url) => {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
    headers: { "User-Agent": PHOTO_USER_AGENT, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`photo API ${res.status}`);
  return res.json();
};

export class PhotoSource {
  private readonly cache: PhotoCache;
  private readonly now: () => number;
  private readonly burst: number;
  private readonly perSecond: number;
  private tokens: number;
  private refilledAt: number;

  constructor(fetchJson: PhotoFetch = fetchPhotoJson, { now = Date.now, burst = PHOTO_BURST, perSecond = PHOTO_PER_S }: { now?: () => number; burst?: number; perSecond?: number } = {}) {
    this.now = now;
    this.burst = burst;
    this.perSecond = perSecond;
    this.tokens = burst;
    this.refilledAt = now();
    this.cache = new PhotoCache(fetchJson, { url: photoEndpoint, parse: parsePhoto, now });
  }

  /** The aircraft's photo for a hex readHex has passed. */
  async read(hex: string): Promise<PhotoRead> {
    if (!this.cache.holds(hex)) {
      const now = this.now();
      this.tokens = Math.min(this.burst, this.tokens + ((now - this.refilledAt) / 1000) * this.perSecond);
      this.refilledAt = now;
      if (this.tokens < 1) return { kind: "busy", retryAfterS: Math.max(1, Math.ceil((1 - this.tokens) / this.perSecond)) };
      this.tokens -= 1;
    }
    try {
      return { kind: "answer", photo: await this.cache.ask(hex) };
    } catch {
      return { kind: "unavailable" };
    }
  }
}

/** The instance every request of the server shares. */
export const photoSource = new PhotoSource();
