import { type AirsideContext, assess, countTraffic, type FlightState, groundHeading, pickFeatured, type Place, type Situation, type TrafficCounts } from "./aircraft-state";
import type { AirportMap } from "./airport-map";
import { AIRPORTS, type Airport } from "./airports";
import { FEET, KNOTS, toGeo } from "./geo";
import { classify, MODEL_LENGTH } from "./aircraft-class";
import { aircraftNames } from "./flight-names";
import { Pavement } from "./pavement";
import { names, routeFits } from "./route-fit";
import type { FlightRoute } from "./routes";
import type { SceneAircraft } from "./scene/airport-scene";
import { FADE_IN, PLAYBACK_DELAY, type TrackedAircraft } from "./tracker";
import type { TrafficSnapshot } from "./traffic";

/**
 * Turns what the tracker says at one moment into what the page shows: an aircraft for the scene and a
 * card's worth of words for each, the counts, and the flight the view opens on.
 */

/** Everything the selected-flight card and the leader-line tag print. */
export interface FlightCard {
  id: string;
  callsign: string;
  /** What the aircraft is, for its own line: "Airbus A321", the code when unnamed, "Type unknown" with none. */
  aircraft: string;
  /** The operator alone, when the callsign names one. */
  airline: string | null;
  state: FlightState;
  /** "Takeoff roll, runway 9R". */
  headline: string;
  /** "Takeoff roll · 47 kt". */
  tag: string;
  speed: string;
  heading: string;
  /** Height above the field, "480 ft AGL", or "Ground". */
  altitude: string;
  /** The tail number, "N301DV", when the feed carries one. Optional: the world map's card (globe/map-flight.ts) has none to give. */
  registration?: string | null;
  /** In the air, the vertical rate as shown ("↑ 1,830 fpm", "↓ 640 fpm", or "Level" under LEVEL_FPM) and as read out ("Climbing 1,830 fpm"); null on the ground or when the feed sends none. */
  climb?: { shown: string; said: string } | null;
  /** Where it flies from and to, when known (this airport is always one end). */
  route: FlightRoute | null;
  /** Leaving this airport or coming in: from the route, else from what it is doing; null when neither says. */
  direction: "outbound" | "inbound" | null;
  /** The gate or stand it is at, or (`left`) the one it was last seen parked at before it moved off. */
  gate: (Place & { left: boolean }) | null;
}

export interface TrafficEntry {
  aircraft: TrackedAircraft;
  situation: Situation;
  scene: SceneAircraft;
  /** The card's route and direction, for what reads them of every aircraft every frame without writing its card. */
  ends: Pick<FlightCard, "route" | "direction">;
  card: FlightCard;
}

export interface TrafficFrame {
  entries: TrafficEntry[];
  counts: TrafficCounts;
  featured: TrafficEntry | null;
}

/**
 * The clock at which a single fixture snapshot is drawn: the tracker's playback moment two seconds
 * after the snapshot, so every aircraft has faded fully in and moved as little as possible.
 */
export function fixtureTime(snapshot: TrafficSnapshot): number {
  return snapshot.time + PLAYBACK_DELAY + FADE_IN;
}

/**
 * Share of the way the snap moves toward its new offset each frame. Where the nearest pavement
 * changes (between two taxiways, at a junction) the aircraft eases across instead of jumping.
 */
const SNAP_EASE = 0.15;

/** The model an aircraft is drawn as, and its scale against that model. */
function drawn(a: TrackedAircraft): { model: SceneAircraft["model"]; size: number } {
  const { model, lengthM } = classify(a.typeCode, a.category, a.military);
  return { model, size: lengthM / MODEL_LENGTH[model] };
}

/** The gate or stand an aircraft was last parked at, and whether it was already parked there when first seen. */
interface LastPlace {
  place: Place;
  firstSeenThere: boolean;
}

/** All that an aircraft's situation and card are read from: a field `assess` or `card` comes to read is added here. The tracker gives a new object each frame, the same in all of these for one standing still. */
const READ_FROM = ["x", "y", "altitudeFt", "headingDeg", "headingKnown", "groundSpeedKt", "onGround", "verticalRateFpm", "category", "typeCode", "callsign", "registration"] as const satisfies readonly (keyof TrackedAircraft)[];

/** An aircraft as last read, kept for as long as the next frame brings the same again. */
interface LastRead {
  aircraft: TrackedAircraft;
  before: FlightState | undefined;
  situation: Situation;
  card: { route: FlightRoute | null; place: LastPlace | undefined; taxiingIn: boolean; built: FlightCard } | null;
  /** The route sent for its callsign as last judged against this read (routeFits), and whether it fit. */
  fit: { sent: FlightRoute; taxiingIn: boolean; fits: boolean } | null;
}

/**
 * Under this vertical rate either way, ft/min, an aircraft in the air reads as level: ADS-B rates wobble by
 * a hundred or so in level flight, and an arrow for that would say it is climbing when it is not.
 */
const LEVEL_FPM = 250;

/** The vertical rate as the card prints it and reads it out, to the nearest 10 ft/min; null on the ground or with no rate sent. */
function climbOf(a: TrackedAircraft, vehicle: boolean | undefined): FlightCard["climb"] {
  if (a.onGround || vehicle || a.verticalRateFpm === null) return null;
  if (Math.abs(a.verticalRateFpm) < LEVEL_FPM) return { shown: "Level", said: "Level" };
  const rate = `${(Math.round(Math.abs(a.verticalRateFpm) / 10) * 10).toLocaleString("en-US")} fpm`;
  return a.verticalRateFpm > 0 ? { shown: `↑ ${rate}`, said: `Climbing ${rate}` } : { shown: `↓ ${rate}`, said: `Descending ${rate}` };
}

function card(a: TrackedAircraft, s: Situation, route: FlightRoute | null, here: string, last: LastPlace | undefined, taxiingIn: boolean): FlightCard {
  const speedKt = a.groundSpeedKt === null ? null : Math.round(a.groundSpeedKt);
  const speed = speedKt === null ? "—" : `${speedKt} kt`;
  const direction = directionOf(route, s.state, here, taxiingIn);
  return {
    id: a.id,
    callsign: a.callsign ?? a.id.toUpperCase(),
    ...aircraftNames(a.callsign, a.typeCode),
    registration: a.registration ?? null,
    climb: climbOf(a, s.vehicle),
    state: s.state,
    headline: s.runway ? `${s.activity}, runway ${s.runway}` : s.activity,
    tag: speedKt !== null && s.moving ? `${s.activity} · ${speed}` : s.activity,
    speed,
    heading: a.headingKnown ? `${String(Math.round(a.headingDeg) % 360).padStart(3, "0")}°` : "—",
    altitude: a.onGround || s.vehicle ? "Ground" : `${(Math.round(s.aglFt / 10) * 10).toLocaleString("en-US")} ft AGL`,
    route,
    direction,
    gate: s.place ? { ...s.place, left: false } : last && s.moving && leftFrom(last, direction) ? { ...last.place, left: true } : null,
  };
}

/**
 * Whether moving off `last` means leaving its gate. An arrival that paused by a gate on its way in has
 * not left it: so without a route to say it is outbound, only an aircraft already parked there when
 * first seen counts.
 */
function leftFrom(last: LastPlace, direction: FlightCard["direction"]): boolean {
  return direction === "outbound" || (direction === null && last.firstSeenThere);
}

/** Which way a flight is going: by its route, else inbound for an arrival still taxiing in (`taxiingIn`), else by its state. */
function directionOf(route: FlightRoute | null, state: FlightState, here: string, taxiingIn: boolean): FlightCard["direction"] {
  if (route) return route.origin.code.toLowerCase() === here ? "outbound" : "inbound";
  if (taxiingIn) return "inbound";
  if (state === "departing") return "outbound";
  if (state === "arriving") return "inbound";
  return null;
}

export class TrafficView {
  private readonly ctx: AirsideContext;
  /** Each aircraft's last state: settles takeoff versus landing on a runway. */
  private readonly previous = new Map<string, FlightState>();
  /** Headings guessed for ground aircraft that never sent one, by id and the position they were guessed at. */
  private readonly guessed = new Map<string, { x: number; y: number; heading: number }>();
  private readonly pavement: Pavement;
  /** Each ground aircraft's current offset onto the pavement, metres east and north. */
  private readonly snaps = new Map<string, { dx: number; dy: number }>();
  /** Where on the pavement each ground aircraft's reported position was found to belong. */
  private readonly offsets = new Map<string, { x: number; y: number; offset: [number, number] }>();
  /** Each aircraft as last read. */
  private readonly reads = new Map<string, LastRead>();
  /** The gate or stand each aircraft was last seen parked at. */
  private readonly places = new Map<string, LastPlace>();
  /**
   * The aircraft last seen arriving here in the air, by id, kept once on the ground until they park at a gate or
   * stand (or are read in the air doing anything else): an arrival taxiing in, whose route out of here is its next leg.
   */
  private readonly arrived = new Set<string>();
  /** Routes by callsign, as the feed has sent them; kept when a later answer leaves one out. */
  private readonly routes = new Map<string, FlightRoute>();
  private readonly here: string;
  private readonly airport: Airport;

  constructor(
    private readonly map: AirportMap,
    airport: Airport,
  ) {
    this.ctx = { runways: map.runways, gates: map.gates, stands: map.stands, elevationFt: airport.elevationFt };
    this.here = airport.code;
    this.airport = airport;
    this.pavement = new Pavement(map);
  }

  /** Takes in the routes a traffic answer carried. */
  addRoutes(routes: Record<string, FlightRoute> | undefined): void {
    for (const [callsign, route] of Object.entries(routes ?? {})) this.routes.set(callsign, route);
  }

  /**
   * Drops what it remembers about each aircraft (its last state, pavement snap, last gate), keeping the
   * routes: for when the picture jumps to another moment, where that memory would be wrong.
   */
  forget(): void {
    this.previous.clear();
    this.guessed.clear();
    this.snaps.clear();
    this.offsets.clear();
    this.reads.clear();
    this.places.clear();
    this.arrived.clear();
  }

  frame(list: TrackedAircraft[]): TrafficFrame {
    const entries: TrafficEntry[] = [];
    const seen = new Set<string>();
    for (const tracked of list) {
      seen.add(tracked.id);
      let a = tracked;
      const snap = this.snap(a);
      if (snap.dx || snap.dy) a = { ...a, x: a.x + snap.dx, y: a.y + snap.dy };
      if (!a.headingKnown && a.onGround) a = { ...a, headingDeg: this.guess(a) };
      const before = this.previous.get(a.id);
      const last = this.reads.get(a.id);
      const same = last !== undefined && last.before === before && READ_FROM.every((k) => last.aircraft[k] === a[k]);
      const read: LastRead = same ? last : { aircraft: a, before, situation: assess(a, this.ctx, before), card: null, fit: null };
      if (!same) this.reads.set(a.id, read);
      const { situation } = read;
      this.previous.set(a.id, situation.state);
      if (situation.place) {
        const at = this.places.get(a.id);
        const there = at && at.place.kind === situation.place.kind && at.place.ref === situation.place.ref;
        const firstSeenThere = before === undefined || (!!there && at.firstSeenThere);
        if (!there || at.firstSeenThere !== firstSeenThere) this.places.set(a.id, { place: situation.place, firstSeenThere });
      }
      if (!a.onGround) {
        if (situation.state === "arriving") this.arrived.add(a.id);
        else this.arrived.delete(a.id);
      } else if (situation.state === "parked") this.arrived.delete(a.id);
      const taxiingIn = a.onGround && this.arrived.has(a.id);
      const speedMps = (a.groundSpeedKt ?? 0) * KNOTS;
      // Routes are kept as sent and judged at each new read, as the World map judges them (route-fit.ts): a route
      // that does not fit what the aircraft is doing (a callsign's next leg out of here as it lands) is no route.
      const sent = (a.callsign && this.routes.get(a.callsign)) || null;
      if (sent && (read.fit?.sent !== sent || read.fit.taxiingIn !== taxiingIn)) read.fit = { sent, taxiingIn, fits: this.fits(sent, a, taxiingIn) };
      const route = sent && read.fit?.fits ? sent : null;
      const lastPlace = this.places.get(a.id);
      const here = this.here;
      entries.push({
        aircraft: a,
        situation,
        get ends() {
          return { route, direction: directionOf(route, situation.state, here, taxiingIn) };
        },
        // Written when read, and once: the page reads a few cards four times a second, not every card every frame.
        get card() {
          if (read.card?.route !== route || read.card.place !== lastPlace || read.card.taxiingIn !== taxiingIn) read.card = { route, place: lastPlace, taxiingIn, built: card(a, situation, route, here, lastPlace, taxiingIn) };
          return read.card.built;
        },
        scene: {
          id: a.id,
          x: a.x,
          y: a.y,
          heightM: situation.aglFt * FEET,
          headingDeg: a.headingDeg,
          state: situation.state,
          ...drawn(a),
          // An aircraft whose direction is unknown is drawn still: no trail pointing the wrong way.
          speedMps: a.headingKnown ? speedMps : 0,
          climbMps: a.onGround ? 0 : ((a.verticalRateFpm ?? 0) / 60) * FEET,
          fade: a.fade,
        },
      });
    }
    for (const id of this.previous.keys()) if (!seen.has(id)) this.previous.delete(id);
    for (const id of this.guessed.keys()) if (!seen.has(id)) this.guessed.delete(id);
    for (const id of this.snaps.keys()) if (!seen.has(id)) this.snaps.delete(id);
    for (const id of this.places.keys()) if (!seen.has(id)) this.places.delete(id);
    for (const id of this.offsets.keys()) if (!seen.has(id)) this.offsets.delete(id);
    for (const id of this.reads.keys()) if (!seen.has(id)) this.reads.delete(id);
    for (const id of this.arrived) if (!seen.has(id)) this.arrived.delete(id);
    const featured = pickFeatured(entries.map((e) => ({ x: e.aircraft.x, y: e.aircraft.y, situation: e.situation, entry: e })))?.entry ?? null;
    return { entries, counts: countTraffic(entries.map((e) => ({ onGround: e.aircraft.onGround, situation: e.situation }))), featured };
  }

  /**
   * Whether `route` fits the aircraft `a` as the World map judges it (routeFits), from where the aircraft is. An
   * arrival taxiing in (`taxiingIn`) is judged here too, where routeFits leaves the ground alone: a route out of
   * this airport to another is its next leg, not the one it flew in on. Parked, it is not judged.
   */
  private fits(route: FlightRoute, a: TrackedAircraft, taxiingIn: boolean): boolean {
    if (taxiingIn && names(route.origin, this.airport) && !names(route.destination, this.airport)) return false;
    const [latitude, longitude] = a.latitude !== undefined && a.longitude !== undefined ? [a.latitude, a.longitude] : toGeo(this.airport, a.x, a.y);
    return routeFits(route, { latitude, longitude, altitudeFt: a.altitudeFt, onGround: a.onGround, verticalRateFpm: a.verticalRateFpm, headingDeg: a.headingDeg }, AIRPORTS);
  }

  /**
   * How far to move an aircraft to put it on the pavement: position noise and dead reckoning can
   * leave a ground aircraft on the grass. Eased from frame to frame, except on first sight.
   */
  private snap(a: TrackedAircraft): { dx: number; dy: number } {
    const [dx, dy] = a.onGround ? this.offset(a) : [0, 0];
    const previous = this.snaps.get(a.id);
    const next = previous ? { dx: previous.dx + (dx - previous.dx) * SNAP_EASE, dy: previous.dy + (dy - previous.dy) * SNAP_EASE } : { dx, dy };
    this.snaps.set(a.id, next);
    return next;
  }

  /** How far off the pavement its reported position is, found once for each position. */
  private offset({ id, x, y }: TrackedAircraft): [number, number] {
    const last = this.offsets.get(id);
    if (last && last.x === x && last.y === y) return last.offset;
    const offset = this.pavement.offset(x, y);
    this.offsets.set(id, { x, y, offset });
    return offset;
  }

  private guess(a: TrackedAircraft): number {
    const cached = this.guessed.get(a.id);
    if (cached && Math.hypot(cached.x - a.x, cached.y - a.y) < 5) return cached.heading;
    const heading = groundHeading(this.map, a.x, a.y);
    this.guessed.set(a.id, { x: a.x, y: a.y, heading });
    return heading;
  }
}
