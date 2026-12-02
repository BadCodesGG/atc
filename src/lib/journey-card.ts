import { toLocal } from "./geo";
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

/** The card of a flight that went quiet by its stand: parked there and standing still, as an aircraft read parked would show. */
export function arrivedCard(card: FlightCard, { place }: JourneyArrival): FlightCard {
  const where = place ? `At ${place.kind} ${place.ref}` : "Parked";
  return { ...card, state: "parked", headline: where, tag: where, speed: "0 kt", gate: place && { ...place, left: false } };
}

type Coord = readonly [number, number] | readonly number[];

/** Metres along each [longitude, latitude] line, added up: the way left the map draws ahead of a flight, in its parts. */
export function lineMetres(...lines: readonly (readonly Coord[])[]): number {
  let total = 0;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) total += Math.hypot(...toLocal({ latitude: line[i - 1][1], longitude: line[i - 1][0] }, line[i][1], line[i][0]));
  }
  return total;
}

const MILE_M = 1609.344;
const KNOT_MPH = 1.150779;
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

/**
 * The Journey card's Landing line: where the followed flight is landing, the runway it is likely landing on, about
 * how long and how far it has to go along the line the map draws ahead of it ("Landing CLT, likely runway 18C,
 * about 14 min, 120 mi to go"). Near the field it is "Landing soon at CLT". No runway known leaves the runway out;
 * no ground speed, or one too slow to mean anything, leaves the time out; no destination, or the flight on the
 * ground, is no line at all.
 */
export function landingLine({
  destination,
  runway,
  remainingM,
  groundSpeedKt,
  onGround,
}: {
  /** The destination as the card names it: its code, else its city; null with none known. */
  destination: string | null;
  /** The runway end it is likely landing on ("18C"); null with none known. */
  runway: string | null;
  /** Metres left along the line the map draws: the climb-out still ahead, the estimate and the approach. */
  remainingM: number;
  groundSpeedKt: number | null;
  onGround: boolean;
}): string | null {
  if (!destination || onGround) return null;
  const onRunway = runway ? `likely runway ${runway}` : null;
  const miles = remainingM / MILE_M;
  if (miles < SOON_MI) return [`Landing soon at ${destination}`, onRunway].filter(Boolean).join(", ");
  const time = groundSpeedKt !== null && groundSpeedKt > SLOW_KT ? `about ${duration((miles / (groundSpeedKt * KNOT_MPH)) * 60)}` : null;
  return [`Landing ${destination}`, onRunway, time, `${Math.round(miles).toLocaleString("en-US")} mi to go`].filter(Boolean).join(", ");
}

/**
 * A line of text worked out again only once it has been held `ms` (of the wall's clock, not the feed's: a recording
 * plays faster), so a card that reads it four times a second still changes it at most that often.
 */
export class HeldText {
  private text: string | null = null;
  private at = -Infinity;

  constructor(private readonly ms: number) {}

  get(now: number, work: () => string | null): string | null {
    if (now - this.at >= this.ms) {
      this.text = work();
      this.at = now;
    }
    return this.text;
  }
}
