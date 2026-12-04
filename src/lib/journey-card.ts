import { figure } from "./airports-in-view";
import { KNOTS } from "./geo";
import { metres } from "./journey-procedure";
import { MILE_M } from "./my-location";
import type { JourneyArrival } from "./journey-follow";
import type { FlightCard } from "./traffic-view";

/**
 * Which flight the diorama's card is of. While a journey is on, the card is the followed flight's from the
 * journey's first frame to its last, in whichever diorama shows it: the reader's pick is a tracker of what
 * was last clicked in this diorama, and a diorama on show before the journey began (a flight followed from
 * the map into the airport the page was already showing) was never told of the flight, so it would show its
 * featured one until the flight reached its own feed. A journey's flight missing from the feed (the feeds
 * drop an aircraft whose position is a minute old) keeps its card as it was last drawn, `held`, and never
 * gives way to another flight's.
 */
export function selectedOf<T extends { aircraft: { id: string } }>({
  entries,
  picked,
  featured,
  journey,
  held,
}: {
  entries: readonly T[];
  picked: string | null;
  featured: T | null;
  journey: { hex: string } | null;
  /** The journey's flight as it was last drawn by this diorama, if it ever was. */
  held: T | null;
}): T | null {
  const id = journey ? journey.hex : picked;
  const entry = id === null ? undefined : entries.find((e) => e.aircraft.id === id);
  if (entry) return entry;
  if (!journey) return featured;
  return held && held.aircraft.id === journey.hex ? held : null;
}

/** The journey's flight as an airport's diorama last drew it: `selectedOf`'s `held`. */
export interface HeldDrawn<T> {
  airport: string;
  entry: T;
}

/**
 * What the diorama of `airport` holds of the journey's flight after a frame that drew it (`drawn`) or did not. It
 * outlives the diorama's scene: a scene rebuilt at the same airport while the feed has lost the flight (a theme
 * switch) keeps the card. Another airport's drawing, another journey's flight, or none, is not kept.
 */
export function heldDrawn<T extends { aircraft: { id: string } }>(held: HeldDrawn<T> | null, { airport, journey, drawn }: { airport: string; journey: { hex: string } | null; drawn: T | null }): HeldDrawn<T> | null {
  if (!journey) return null;
  if (drawn && drawn.aircraft.id === journey.hex) return { airport, entry: drawn };
  return held && held.airport === airport && held.entry.aircraft.id === journey.hex ? held : null;
}

/** The card of a flight that went quiet by its stand: parked there and standing still, as an aircraft read parked would show. */
export function arrivedCard(card: FlightCard, { place }: JourneyArrival): FlightCard {
  const where = place ? `At ${place.kind} ${place.ref}` : "Parked";
  return { ...card, state: "parked", headline: where, tag: where, speed: "0 kt", gate: place && { ...place, left: false } };
}

/** Metres along each [longitude, latitude] line, added up: the way left the map draws ahead of a flight, in its parts. */
export function lineMetres(...lines: readonly (readonly (readonly number[])[])[]): number {
  let total = 0;
  for (const line of lines) for (let i = 1; i < line.length; i++) total += metres(line[i - 1], line[i]);
  return total;
}

/** Nearer than this, statute miles, the flight is landing soon: a distance and a time would only count down. */
const SOON_MI = 3;
/** A ground speed at or under this, knots, says nothing of when it lands (a taxi, or a bad report), as the ETA has it (journeyProgress). */
const SLOW_KT = 50;

/** "14 min" under an hour, "1 hr 55 min" (to the nearest 5 minutes) from an hour up; never under a minute. */
function duration(minutes: number): string {
  if (minutes < 59.5) return `${Math.max(1, Math.round(minutes))} min`;
  const rounded = Math.round(minutes / 5) * 5;
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return rest ? `${hours} hr ${rest} min` : `${hours} hr`;
}

/** What the Landing line is worked out from. */
export interface LandingFacts {
  /** The destination as the card names it: its code, else its city; null with none known. */
  destination: string | null;
  /** The runway end it is likely landing on ("18C"); null with none known. */
  runway: string | null;
  /** Metres left along the line the map draws: the climb-out still ahead, the estimate and the approach. */
  remainingM: number;
  groundSpeedKt: number | null;
  onGround: boolean;
}

/** Seconds to fly `remainingM` at the ground speed now; null with none, or one too slow to say anything (SLOW_KT). */
function landingSeconds({ remainingM, groundSpeedKt }: Pick<LandingFacts, "remainingM" | "groundSpeedKt">): number | null {
  return groundSpeedKt !== null && groundSpeedKt > SLOW_KT ? remainingM / (groundSpeedKt * KNOTS) : null;
}

/**
 * The Journey card's Landing line: where the followed flight is landing, the runway it is likely landing on, about
 * how long and how far it has to go along the line the map draws ahead of it ("Landing CLT, likely runway 18C,
 * about 14 min, 120 mi to go"). Near the field it is "Landing soon at CLT". No runway known leaves the runway out;
 * no ground speed, or one too slow to mean anything, leaves the time out; no destination, or the flight on the
 * ground, is no line at all.
 */
export function landingLine(facts: LandingFacts): string | null {
  const { destination, runway, remainingM, onGround } = facts;
  if (!destination || onGround) return null;
  const onRunway = runway ? `likely runway ${runway}` : null;
  const miles = remainingM / MILE_M;
  if (miles < SOON_MI) return [`Landing soon at ${destination}`, onRunway].filter(Boolean).join(", ");
  const seconds = landingSeconds(facts);
  const time = seconds === null ? null : `about ${duration(seconds / 60)}`;
  return [`Landing ${destination}`, onRunway, time, `${figure(Math.round(miles))} mi to go`].filter(Boolean).join(", ");
}

/** The Landing line and the arrival it gives (ms, the feed's clock), on one estimate: the card's ETA clock is the line's time on from now. */
export interface Landing {
  line: string;
  /** Null where the line gives no time. */
  arrivalMs: number | null;
}

/** The Landing line (landingLine) at `nowMs`, and the arrival on the same estimate; null where there is no line. */
export function landing(facts: LandingFacts & { nowMs: number }): Landing | null {
  const line = landingLine(facts);
  if (!line) return null;
  const seconds = landingSeconds(facts);
  return { line, arrivalMs: seconds === null ? null : facts.nowMs + seconds * 1000 };
}
