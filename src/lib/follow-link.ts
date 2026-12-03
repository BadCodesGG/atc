import { type FlightAnswer, isFlightAnswer } from "./flight-lookup";
import { EN_ROUTE_OFFERED, type EnRouteCamera } from "./globe/en-route";
import { readHex } from "./hex";

/**
 * A **Resume** (CONTEXT.md): the address, or a share link, made while a flight is followed names the flight and
 * the En-route camera picked for it (`?flight=JBU1897&follow=chase`), so a reload or a fresh open follows it again
 * in that camera. The map's position stays in the hash as the address always carries it (the Journey's flat shot in
 * a 3D camera), under the same My location rule (writableView, shareableMap): the follow itself holds no position.
 */

/** The parameter naming a flight in the address: a selection's, or with FOLLOW_PARAM a Resume's. */
export const FLIGHT_PARAM = "flight";
/** The parameter that marks a flight in the address as followed, holding the En-route camera it was followed in. */
export const FOLLOW_PARAM = "follow";

export interface FollowLink {
  /** The followed flight's callsign, or its hex upper-cased where it has none. */
  flight: string;
  camera: EnRouteCamera;
}

/** What a flight name may be to be followed again: a callsign, a tail number (a hyphen and all) or a hex, at most eight. */
const NAME = /^[A-Z0-9][A-Z0-9-]{1,7}$/;

/** Whether an address's parameters ask to follow a flight again: its `flight=` is the Resume's, not a selection's. */
export const asksToFollow = (params: URLSearchParams): boolean => params.has(FOLLOW_PARAM);

/** The camera a Resume's flight goes back into once its Journey starts, with the flight's name (as the address has it) and hex. */
export interface ResumeCamera {
  name: string;
  hex: string | null;
  camera: EnRouteCamera;
}

/** The En-route camera a written value names, Map where it names none the Journey card offers. */
export const followCamera = (value: string | null): EnRouteCamera => EN_ROUTE_OFFERED.find((c) => c === value) ?? "map";

/** The flight an address asks to follow again, and in which camera; null unless it has both `flight=` (a name it could be) and `follow=`. */
export function readFollow(href: string): FollowLink | null {
  const params = new URL(href).searchParams;
  const follow = params.get(FOLLOW_PARAM);
  const flight = params.get(FLIGHT_PARAM)?.trim().toUpperCase() ?? "";
  if (follow === null || !NAME.test(flight)) return null;
  return { flight, camera: followCamera(follow) };
}

/**
 * The address with the followed flight and its camera written in, every other part kept; with null, the follow and
 * its flight taken out (a flight with no follow, a search pick's, stays).
 */
export function withFollow(href: string, follow: FollowLink | null): URL {
  const url = new URL(href);
  if (follow) {
    url.searchParams.set(FLIGHT_PARAM, follow.flight);
    url.searchParams.set(FOLLOW_PARAM, follow.camera);
  } else if (url.searchParams.has(FOLLOW_PARAM)) {
    url.searchParams.delete(FOLLOW_PARAM);
    url.searchParams.delete(FLIGHT_PARAM);
  }
  return url;
}

/**
 * The address without its `follow=` (and the `flight=` beside it) when it asks to follow but names no flight that
 * could be followed (`?follow=chase` alone, `?flight=&follow=side`); null when it has no follow, or one readFollow
 * takes. Left in, a stray follow made a later search pick's `flight=` read as a Resume's on the next reload.
 */
export function strayFollow(href: string): URL | null {
  if (!asksToFollow(new URL(href).searchParams) || readFollow(href)) return null;
  return withFollow(href, null);
}

export type FollowFetcher = (url: string) => Promise<{ status: number; body: unknown }>;

/** Where the followed flight is now: found on the feed, gone from it, or unknown (the feed could not be asked). */
export type FollowedLookup = { kind: "found"; flight: FlightAnswer } | { kind: "gone" } | { kind: "unknown" };

/**
 * Why a Resume did not follow its flight again: gone from the feed, the feed not asked, or (`unshown`) found on the
 * feed but never drawn on the map for the follow to start on.
 */
export type ResumeMiss = Exclude<FollowedLookup["kind"], "found"> | "unshown";

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const pageFetcher: FollowFetcher = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  return { status: res.status, body: res.ok ? await res.json() : null };
};

/** The hex feed's aircraft as a flight found anywhere: in the air, with a position, or null. */
function airborne(body: unknown): FlightAnswer | null {
  const a = (body as { aircraft?: Record<string, unknown> | null } | null)?.aircraft;
  if (!a || a.onGround === true || !finite(a.latitude) || !finite(a.longitude)) return null;
  const hex = typeof a.id === "string" ? readHex(a.id) : null;
  return {
    hex,
    callsign: typeof a.callsign === "string" ? a.callsign : null,
    registration: null,
    typeCode: typeof a.typeCode === "string" ? a.typeCode : null,
    latitude: a.latitude,
    longitude: a.longitude,
    altitudeFt: finite(a.altitudeFt) ? a.altitudeFt : 0,
    groundSpeedKt: finite(a.groundSpeedKt) ? a.groundSpeedKt : null,
    route: null,
  };
}

/**
 * Looks the followed flight up on the feed, as the search's flight elsewhere is (`/api/flight/`), and by its hex
 * (`/api/hex/`) where the name is one and no callsign answers. Only an answer that the feed has no such flight in
 * the air is "gone": an outage, a busy server or an answer not understood is "unknown".
 */
export async function lookupFollowed(name: string, fetcher: FollowFetcher = pageFetcher): Promise<FollowedLookup> {
  try {
    const byName = await fetcher(`/api/flight/${encodeURIComponent(name)}`);
    if (byName.status === 200) return isFlightAnswer(byName.body) ? { kind: "found", flight: byName.body } : { kind: "unknown" };
    if (byName.status !== 404 && byName.status !== 400) return { kind: "unknown" };
    const hex = readHex(name);
    if (!hex) return { kind: "gone" };
    const byHex = await fetcher(`/api/hex/${hex}`);
    if (byHex.status !== 200) return { kind: "unknown" };
    const flight = airborne(byHex.body);
    return flight ? { kind: "found", flight } : { kind: "gone" };
  } catch {
    return { kind: "unknown" };
  }
}

/** What the notice strip says when a followed flight cannot be followed again. */
export function resumeNotice(name: string, kind: ResumeMiss): string {
  if (kind === "gone") return `${name} is no longer on the feed, so it is not being followed.`;
  if (kind === "unshown") return `${name} could not be shown, so it is not being followed.`;
  return `${name} could not be found on the feed just now, so it is not being followed.`;
}
