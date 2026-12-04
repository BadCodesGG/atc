"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { flushSync } from "react-dom";
import { type KeyboardEvent, type RefObject, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { countTraffic, pickFeatured, type TrafficCounts } from "@/lib/aircraft-state";
import type { AirportMap, Point } from "@/lib/airport-map";
import type { NasStatus } from "@/lib/faa-status";
import { AIRPORTS, type Airport, airportByCode } from "@/lib/airports";
import { type ClockFace, clockFace, clockFormat, NO_CLOCK, shownClock } from "@/lib/clock";
import type { GlobeMap } from "@/lib/globe/globe-map";
import { AIRCRAFT_GLYPH, BEACON_RADIUS_PX, GLYPH_BOX, GLYPH_PX } from "@/lib/globe/aircraft-glyph";
import { FrameCap, type GraphicsChoice, type GraphicsState } from "@/lib/graphics";
import { groundView, liftView, orbitToMap } from "@/lib/globe/camera";
import { MapStart, openingHash } from "@/lib/globe/map-start";
import { journeyIconSize, PALETTES } from "@/lib/globe/map-style";
import { EN_ROUTE_OFFERED, type EnRouteCamera, enRouteKey } from "@/lib/globe/en-route";
import { arrivalCamera, enRouteOffered, enRouteShare, handoverBand, mapCamera } from "@/lib/globe/en-route-journey";
import { fogReach } from "@/lib/journey";
import { type Band, landingAirport, overAirport, reveal, revealMask, switchesToLanding } from "@/lib/globe/handover";
import { type Filters, filterOptions, NO_FILTERS, type FilterOptions, filtersActive, Ghosts, GHOST_MS, matches, NO_OPTIONS, rememberSeen, snapshotSubject, type Subject, subjectOfEntry, withFilters } from "@/lib/filters";
import { toGeo, toLocal } from "@/lib/geo";
import type { JourneyFix } from "@/lib/journey-follow";
import { withAirport } from "@/lib/airport-url";
import { mapHashOf, parseMapHash, shareLink } from "@/lib/share-link";
import { DEFAULT_RADIUS_MI, isRoughFix, MILE_M, nearestAirport, nearestKnown, overhead, type RadiusMi, shareableMap, shareNoteFor, stripPosition } from "@/lib/my-location";
import { BackFromHere, type Fix, MyLocationButton, OverheadPane, type OverheadProps, useMyLocation } from "./my-location";
import type { FeedSource } from "@/lib/feed-source";
import { Journey, type JourneyStatus } from "@/lib/journey-follow";
import { feedSourceFor } from "@/lib/journey-source";
import { readHex } from "@/lib/hex";
import type { FlightRoute } from "@/lib/routes";
import { activeMovements, type Movements as MovementsData } from "@/lib/movements";
import type { AirportScene, ScenePath } from "@/lib/scene/airport-scene";
import type { Area } from "@/lib/scene/camera";
import { type CameraMode, cameraModes, CameraRig, lookDrag, lookKey, MODES, type ModeLook, modeShot } from "@/lib/scene/cameras";
import type { Rect, SceneLabel } from "@/lib/scene/labels";
import { ease, type OrbitView, orbit, pan, panAlong, turn, zoom } from "@/lib/scene/orbit";
import { MODEL, type SceneTheme, THEMES, type ThemeKey } from "@/lib/scene/theme";
import { viewKey } from "@/lib/scene/view-keys";
import { fixtureFeed, recordFeedAnswer, recordFeedFailure, startFeed } from "@/lib/feed-health";
import type { SharedSky, TrafficFeed } from "@/lib/shared-sky";
import { PLAYBACK_DELAY } from "@/lib/tracker";
import type { TrafficSnapshot } from "@/lib/traffic";
import type { FlightCard as FlightCardData, TrafficEntry, TrafficView } from "@/lib/traffic-view";
import type { OpsView, PathPulse } from "@/lib/path-pulse";
import { airportsInView } from "@/lib/airports-in-view";
import { covered, freeStrip, tapFlightOf } from "@/lib/sheet";
import { COLUMN_START, TimeBar, type TimeBarReplay, useTrafficReadout } from "./chrome";
import { useReaderClock } from "./use-reader-clock";
import { CameraSwitch, ESTIMATES_NOTE, FlightCard, JourneyCard } from "./cards";
import { AirportPane, type AirportRow, AirportTraffic, MapPane, MenuPane } from "./panes";
import { NoticeStrip, useNotices } from "./notice-strip";
import { Sheet } from "./sheet";
import { Credits, MapButtons, ShowPanel, TopBar } from "./top-bar";
import { type SheetControl, type Showing, useSheet } from "./use-sheet";
import { graphics, useGraphics } from "./use-graphics";
import { useCameraLayer, useCardLayer, useOverheadLayer, usePageLayers } from "./use-layers";
import { type CardLayer, cardOf } from "@/lib/layers";
import { pageAddress } from "@/lib/page-address";
import { isTypingTarget, SearchPane, useSearchKey } from "./search-box";
import { ShareControl } from "./share-control";
import { quietArrival } from "@/lib/journey-arrival";
import { journeyFrame, type ReaderAction, releasesJourney } from "@/lib/journey-release";
import { arrivedCard, heldDrawn, type HeldDrawn, selectedOf } from "@/lib/journey-card";
import { flightPhase, journeyView } from "@/lib/journey-view";
import { type FlightIdentity, lostNote, type MapFlight, mapFlightCard, soughtStep } from "@/lib/globe/map-flight";
import { mapFollowOrigin } from "@/lib/route-fit";
import { skyPoint } from "@/lib/globe/map-traffic";
// weather
import type { Metar } from "@/lib/metar";
import { atmosphere, backdropOver } from "@/lib/scene/atmosphere";
import { localTimeAt, sunPosition } from "@/lib/sun";
// /weather
// replay
import type { Replay, ReplayRate } from "@/lib/replay";
// /replay
// search
import { useSearch } from "./use-search";
import type { SearchProps } from "./search-box";
import type { FlightAnswer } from "@/lib/flight-lookup";
import { remoteSummary, type RemoteSummary } from "@/lib/search";
import { asksToFollow, FLIGHT_PARAM, type FollowLink, lookupFollowed, readFollow, type ResumeCamera, type ResumeMiss, resumeNotice, strayFollow, withFollow } from "@/lib/follow-link";
import { type RadarControl, useRadar } from "./use-radar";
// alerts
import { inBounds } from "@/lib/alerts";
import { MAX_RANGE_M } from "@/lib/traffic";
import { type AlertsControl, useAlerts } from "./use-alerts";
// /alerts
// /search

/** How often the live feed is polled, and how often the counts and card are refreshed from the frame. */
const POLL_MS = 5_000;
const CHROME_MS = 250;
/** A click within this many pixels of an aircraft selects it. */
const PICK_RADIUS = 28;
/** Space the airport keeps from the frame's edges where the Sheet is docked, CSS pixels: beside it, and under the top bar and over the foot. */
const FIELD_MARGIN = { x: 40, top: 88, bottom: 88 };
/** Faded out past this much by the filters, an aircraft counts as left out: it cannot be picked and has no path drawn. */
const GHOSTED = 0.5;
/** How long a link's camera waits for its flight to be selected, ms. */
const CAMERA_WAIT_MS = 40_000;
/** Most aircraft the filters remember having seen (the oldest go first): a day at a busy airport is a few thousand. */
const SEEN_MAX = 4_000;
/** How often the FAA's delay programs are read again. */
const STATUS_MS = 120_000;
/** A drag shorter than this, CSS pixels, is a click. */
const CLICK_PX = 5;
/** How close Follow brings the camera, metres, unless the reader is already closer. */
const FOLLOW_DISTANCE = 1400;
/** Share of the way a followed flight's camera closes on it in a 60th of a second. */
const EASE = 0.14;
/** How long a button's move or Reset view takes, ms. */
const MOVE_MS = 600;
/** How far an arrow key slides the ground, as a share of the camera's distance. */
const KEY_PAN = 0.15;
/**
 * The world map hands over to the diorama between the farthest the diorama lets the camera go and this
 * many times that (a zoom level and a half or so), but never past HANDOVER_MAX_M: the airport has to
 * stay inside the scene's 60 km draw distance.
 */
const HANDOVER_FAR = 3.2;
const HANDOVER_MAX_M = 55_000;
/** How long the Journey card says the 3D view gave way to Map, ms. */
const NOTICE_MS = 8000;
/** How often the map under the diorama is moved to keep up with it, ms: it is hidden, so only its tiles need to be ready. */
const MAP_FOLLOW_MS = 250;
/** How far down the frame, CSS pixels, the colour under the header's fade is read: the middle of its solid part. */
const SCRIM_ROW_PX = 56;
/**
 * How long a flight the search sent the map to may take to be selected there and still be followed,
 * ms: the fly there, and a few reads of its traffic.
 */
const FOUND_WAIT_MS = 40_000;
/** A Resume's flight found on the feed but not followed this long after the search's own wait is said not to be shown. */
const RESUME_GRACE_MS = 2_000;
/** How soon to look again for a found flight selected on the map but not drawn yet, ms. */
const FOUND_RETRY_MS = 250;
/**
 * The followed flight's beacon shows where its model is shorter on screen than BEACON_UNTIL_PX, fully
 * from BEACON_FADE_PX shorter than that; the model's length is measured as a typical airliner's.
 */
const BEACON_UNTIL_PX = 30;
const BEACON_FADE_PX = 14;
const SUBJECT_LENGTH_M = 40;
/** The buildings start to rise once this much of the diorama is in, after the ground plan. */
const RISE_FROM = 0.45;

/** The handover band for a scene: from the diorama's farthest view out to HANDOVER_FAR times it. */
function bandOf(scene: AirportScene): Band {
  const near = scene.bounds.maxDistance;
  return { near, far: Math.max(near * 1.5, Math.min(near * HANDOVER_FAR, HANDOVER_MAX_M)) };
}

/**
 * Which camera leads: the map's (the reader is on the world map, the diorama drawn over it as the camera
 * closes on the airport) or the diorama's (the map kept in step under it). `armed` is set once the map
 * has been outside the diorama's range, so a hand back to the map is not taken straight back. `land` is
 * set by a pick of another airport: the map flies down onto it once its diorama has loaded.
 */
interface Lead {
  by: "map" | "scene";
  armed: boolean;
  land: boolean;
}

/** The world map, which outlives every airport's diorama: the page owns it and hands it to each one. */
interface World {
  /** The map's start: made due once the model is drawn or will not be, and what needs the map before it is there waits in it. */
  mapStart: MapStart;
  /** The map could not be made: nothing is offered that needs it. */
  mapFailed: boolean;
  /** Hands the map the routes read for the flights at a built airport; kept for it while it is not made. */
  addMapRoutes: (routes: Record<string, FlightRoute> | undefined) => void;
  /** The graphics choice, and the tier it comes to. */
  quality: GraphicsState;
  globeRef: RefObject<GlobeMap | null>;
  leadRef: RefObject<Lead>;
  mapRef: RefObject<HTMLDivElement | null>;
  /** The map takes the lead (the diorama hands back) or gives it up; the chrome follows. */
  setLead: (by: Lead["by"]) => void;
  /** Whether the map leads, as React state, for the chrome. */
  onMap: boolean;
  /** Where the feeds come from: the network, or `?fixture=journey`'s recording. Made once, on first ask. */
  source: () => Promise<FeedSource>;
  /** The page's one tracker on the feed's clock, which every view draws from. Made once, on first ask. */
  sky: () => Promise<SharedSky>;
  /** The flight followed gate to gate, which outlives each airport's diorama, and what the chrome shows of it. */
  journeyRef: RefObject<Journey | null>;
  journey: JourneyStatus | null;
  /** The hex of the flight whose journey is under way or just asked for (its Journey is made once the feed source resolves); null with none. */
  journeyHexRef: RefObject<string | null>;
  startJourney: (flight: { hex: string; callsign: string; origin: Airport; route: FlightRoute | null; originKnown?: boolean }, ready?: () => void) => void;
  stopJourney: () => void;
  /** The flight has climbed out of the diorama: the map takes the camera from `view` (aimed at it) and follows it. */
  journeyToMap: (view: OrbitView, airport: Airport, now: number) => void;
  /** It has come down into the destination's diorama, which follows it from here. */
  journeyLanded: () => void;
  /** The chrome's map or diorama layout, apart from which leads: a journey switches it once the map is what shows. */
  showMap: (on: boolean) => void;
  /** The weather radar layer, which belongs to the map and so outlives each airport's diorama. */
  radar: RadarControl;
  /** Browser alerts, which follow the reader from airport to airport and onto the map. */
  alerts: AlertsControl;
  /** The flight selected on the map, which outlives each airport's diorama like the map does; null with none. */
  mapFlight: MapFlight | null;
  /** mapFlight's id, when the page's link selected it. */
  mapLinked: string | null;
  /** Whether the world map has been made (WebGL2, and its code loaded): a flight can be followed on it. */
  globeReady: boolean;
  /** The Sheet, which outlives each airport's diorama. */
  sheet: SheetControl;
  /** The En-route view's camera chosen on the journey (Map when Following starts), and the pick of another. */
  enRoute: EnRouteCamera;
  chooseEnRoute: (camera: EnRouteCamera) => void;
  /** The short notice that the 3D view gave way to Map by itself; null with none. */
  enRouteNotice: string | null;
  /** The Resume (follow-link.ts), which outlives each airport's diorama. */
  resume: ResumeControl;
}

/** A Resume (follow-link.ts): the follow the address the page opened on asks for, and what became of it. */
interface ResumeControl {
  /** The follow the address asks for, handed out once; null when there is none or it was taken. */
  take: () => FollowLink | null;
  /** The En-route camera a resumed flight is followed in once its Journey starts, with the flight's name and hex; null with none waiting. */
  cameraRef: RefObject<ResumeCamera | null>;
  /** The flight it named cannot be followed again: the page says so; gone, the address lets go of the follow (unknown or unshown, a reload asks again). */
  failed: (name: string, kind: ResumeMiss) => void;
  /** What the page says of a Resume that could not follow its flight again; null with nothing to say. */
  note: string | null;
  dismiss: () => void;
}

let webgl2: boolean | null = null;

/** WebGL 2 only: three dropped WebGL 1. Probed once; the probe context is released straight away. */
function supportsWebGL2(): boolean {
  if (webgl2 === null) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
      webgl2 = gl !== null;
    } catch {
      webgl2 = false;
    }
  }
  return webgl2;
}

const noSubscription = () => () => {};

/** Said in the counts' place when a fixture, a recording of other airports, is asked for at one it does not hold. */
const NO_FIXTURE_TRAFFIC = "No recorded aircraft at this airport";

/** A diorama's drawn aircraft as the journey reads a fix: where it is, how high and how fast. */
function journeyFix(entry: TrafficEntry, airport: Airport): JourneyFix {
  const a = entry.aircraft;
  const [latitude, longitude] = toGeo(airport, a.x, a.y);
  return { latitude, longitude, altitudeFt: a.altitudeFt, onGround: a.onGround, groundSpeedKt: a.groundSpeedKt, headingDeg: a.headingDeg, verticalRateFpm: a.verticalRateFpm, callsign: a.callsign, typeCode: a.typeCode };
}

/** What a replay draws for the predicted paths: none, and the same array each frame so the scene skips rebuilding. */
const NO_PATHS: ReturnType<PathPulse["update"]> = [];

// weather
/** How often the airport's METAR is read again: it is issued hourly, and specially when the weather turns. */
const WEATHER_MS = 300_000;

/**
 * The live light and air: the latest report, and an optional time of day to light the model at
 * (`?sun=08:30`, airport time, for shots). Applied to a scene from the frame loop, again only when the
 * scene, the report or the drawn minute changes.
 */
interface LiveWeather {
  metar: Metar | null;
  sunAt: string | null;
  applied: { scene: AirportScene; metar: Metar | null; minute: number } | null;
}

/** The moment drawn, UTC milliseconds, for the feed's time (UTC seconds): that time, or `?sun=`'s time of day on its date. */
function drawnTime(live: LiveWeather, time: number, airport: Airport): number {
  return (live.sunAt && localTimeAt(time * 1000, live.sunAt, airport.timeZone)) || time * 1000;
}

function applyWeather(live: LiveWeather, scene: AirportScene, theme: SceneTheme, time: number, airport: Airport): void {
  const minute = Math.floor(time / 60);
  const last = live.applied;
  if (last && last.scene === scene && last.metar === live.metar && last.minute === minute) return;
  live.applied = { scene, metar: live.metar, minute };
  const { sun, weather } = atmosphere(theme, sunPosition(drawnTime(live, time, airport), airport.latitude, airport.longitude), live.metar);
  scene.setSun(sun);
  scene.setWeather(weather);
}
// /weather
// replay
/** The time bar's view of the replay, in whole seconds so the chrome only changes when the bar would. */
function replayStatus(replay: Replay, liveClock: number, airportClock: Intl.DateTimeFormat): TimeBarReplay {
  const { live, rate, picture, start, end } = replay.status(liveClock);
  return { live, rate, position: Math.round(picture - start), span: Math.round(end - start), since: airportClock.format(new Date(start * 1000)) };
}
// /replay

interface ChromeState {
  /** What the filters leave showing, and how many aircraft there are in all. */
  counts: TrafficCounts | null;
  total: number | null;
  /** The airlines, types and routes the filters offer: those in the traffic drawn (the diorama's, or the map's in view). */
  options: FilterOptions;
  card: FlightCardData | null;
  /** The flight picked while the card is its own (one gone from the traffic leaves the card to the featured flight), and which card it has as a layer (cardOf). */
  pick: CardLayer & { id: string | null };
  /** "Approach: ILS RWY 8L, from FAA CIFP cycle 2610": what the selected flight's drawn path follows, when it is published. */
  procedure: string | null;
  movements: MovementsData | null;
  /** The Diorama's clock: the airport's own time and zone, "14:02 EDT", at the moment it draws (the map shows the reader's, shownClock). */
  clock: ClockFace;
  following: boolean;
  /** Whether the reader has moved the view off the framed one. */
  moved: boolean;
  /** The camera mode, and the modes the selected flight (and the map) can offer. */
  camera: CameraMode;
  cameras: CameraMode[];
  // replay
  replay: TimeBarReplay | null;
  // /replay
  /** On the map, the aircraft it draws in view and how many the filters leave (the header's count); null in the diorama or with none drawn. */
  inView: { shown: number; total: number } | null;
  /** And the airports in view, the busiest first; none while the diorama leads. */
  airports: AirportRow[];
}

/** The traffic side, which outlives any one scene: switching theme rebuilds the model, not the feed. */
interface Traffic {
  map: AirportMap;
  /** This airport's feed of the page's tracker (a frozen recording's own tracker). */
  tracker: TrafficFeed;
  view: TrafficView;
  /** The live clock in the feed's own UTC seconds (frozen for the fixture). */
  clock: () => number;
  // replay
  /** Every snapshot since the page opened, and where the picture is in them. */
  replay: Replay;
  /** The replay's own view of the traffic, so what it remembers about each aircraft never reaches the live one. */
  replayView: TrafficView;
  /** With `?fixture=sequence`: the recorded ATL run, which the board and pulse are played through as well. */
  sequence: TrafficSnapshot[] | null;
  // /replay
  /** Said in the counts' place when there is nothing to count; null when the traffic is as live as it gets. */
  notice: string | null;
}

/**
 * The page's two choices that outlive an airport: the map style and which airport is on. Both are kept
 * in the address (replaced, not pushed, so Back still leaves the page). Switching airport rebuilds
 * everything under it (traffic, ground plan, scene, routes, status) by keying it on the airport. The
 * world map is the page's too, made once, so a switch made on the map (flying down onto another
 * airport) never tears it down mid-flight.
 */
export function AtcApp({ initialTheme, initialAirport, initialFilters }: { initialTheme: ThemeKey; initialAirport: Airport["code"]; initialFilters: Filters }) {
  const [theme, setTheme] = useState<ThemeKey>(initialTheme);
  const [filters, setFilters] = useState<Filters>(initialFilters);
  /** The filters for the map, which is made once, outside React's render. */
  const filtersRef = useRef(initialFilters);
  const [airport, setAirport] = useState<Airport>(() => airportByCode(initialAirport)!);
  /** Set once the reader has switched airports, so the rebuilt header gives the picker its focus back. */
  const [switched, setSwitched] = useState(false);
  // The server cannot probe; it renders as if WebGL 2 is there and the client corrects it.
  const hasWebGL2 = useSyncExternalStore(noSubscription, supportsWebGL2, () => true);
  const mapRef = useRef<HTMLDivElement>(null);
  const globeRef = useRef<GlobeMap | null>(null);
  const leadRef = useRef<Lead>({ by: "scene", armed: false, land: false });
  const [onMap, setOnMap] = useState(false);
  const [mapFlight, setMapFlight] = useState<MapFlight | null>(null);
  /** The flight selected on the map, when the page's own link selected it. */
  const [mapLinked, setMapLinked] = useState<string | null>(null);
  const [globeReady, setGlobeReady] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [mapStart] = useState(() => new MapStart());
  // At the latest: a model slow to come, or that cannot, does not keep the map.
  useEffect(() => {
    const timer = window.setTimeout(mapStart.makeDue, MAP_DUE_MS);
    return () => window.clearTimeout(timer);
  }, [mapStart]);
  /** Every route handed over, for the map when it is made. */
  const mapRoutesRef = useRef<Record<string, FlightRoute>>({});
  const addMapRoutes = useCallback((routes: Record<string, FlightRoute> | undefined) => {
    Object.assign(mapRoutesRef.current, routes);
    globeRef.current?.addRoutes(routes);
  }, []);
  const quality = useGraphics();
  const sheet = useSheet();
  const { frameRef } = sheet;
  /** The theme and airport for the map, which is made once, outside React's render. */
  const themeRef = useRef(initialTheme);
  const airportRef = useRef(airport);

  const setLead = (by: Lead["by"]) => {
    leadRef.current = { ...leadRef.current, by, armed: false };
    setOnMap(by === "map");
  };

  // feed-source
  const sourceRef = useRef<Promise<FeedSource> | null>(null);
  const source = useCallback(() => (sourceRef.current ??= feedSourceFor(new URLSearchParams(window.location.search))), []);
  /**
   * The page's one tracker, on the feed's clock (docs/adr/0001-one-shared-tracker.md): the airport feed, the map's
   * region reads and the journey's reads fill it, and the diorama, the map and the journey all draw from it. It
   * outlives every airport, so the flight a journey follows is where it was when the page lands on the next one.
   */
  const skyRef = useRef<Promise<SharedSky> | null>(null);
  const sky = useCallback(() => (skyRef.current ??= Promise.all([source(), import("@/lib/shared-sky")]).then(([s, { SharedSky }]) => new SharedSky(s))), [source]);
  // /feed-source

  // journey
  const journeyRef = useRef<Journey | null>(null);
  const [journey, setJourney] = useState<JourneyStatus | null>(null);
  const journeyTimer = useRef(0);
  const journeyHexRef = useRef<string | null>(null);
  /**
   * Which start the journey belongs to: bumped by every start and every stop. A start builds its Journey
   * only once the feed source has resolved, and by then the reader may have stopped it or started another,
   * in which case the Journey is never made (it would be an orphan ticking on its own timer, or a journey
   * the reader had already ended).
   */
  const journeyGeneration = useRef(0);
  /** Brings the journey card up to date now rather than at the timer's next tick. */
  const journeyRefresh = useRef<() => void>(() => {});
  /** The En-route camera chosen on the Journey card, and the ref the map's handlers read it from. */
  const [enRoute, setEnRoute] = useState<EnRouteCamera>("map");
  const enRouteRef = useRef<EnRouteCamera>("map");
  /** The notice the Journey card shows when the 3D view gave way to Map by itself; null with none. */
  const [enRouteNotice, setEnRouteNotice] = useState<string | null>(null);
  const noticeTimer = useRef(0);
  /** The camera the card shows chosen, and the notice under it (null clears it), both at once. */
  const setChosen = (camera: EnRouteCamera, notice: string | null = null) => {
    enRouteRef.current = camera;
    setEnRoute(camera);
    setEnRouteNotice(notice);
    window.clearTimeout(noticeTimer.current);
    if (notice) noticeTimer.current = window.setTimeout(() => setEnRouteNotice(null), NOTICE_MS);
  };
  /** The 3D view gave way to Map by itself: the card shows Map chosen, and says why for a while. Read by the map through a ref, as it is made once. */
  const fallbackRef = useRef((notice: string) => setChosen("map", notice));
  useEffect(() => {
    fallbackRef.current = (notice: string) => setChosen("map", notice);
  });
  /**
   * Picks the En-route view's camera. The map takes it while it follows the flight; picked in the origin's
   * Diorama, it waits there and takes over once the map has the flight (mapCamera, journeyToMap).
   */
  const chooseEnRoute = (camera: EnRouteCamera) => {
    setChosen(camera);
    sheet.camera(camera);
    if (!globeRef.current?.driverParked) globeRef.current?.setEnRouteCamera(mapCamera(journeyRef.current?.stage ?? "map", camera));
  };
  // The cameras' keys (1 to 5, enRouteKey) while the Journey card offers them, outside a field being typed in.
  const enRouteKeys = useRef({ offered: false, choose: chooseEnRoute });
  useEffect(() => {
    enRouteKeys.current = { offered: !!journey && enRouteOffered(journey.stage), choose: chooseEnRoute };
  });
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!enRouteKeys.current.offered || e.defaultPrevented || e.repeat || isTypingTarget(e.target)) return;
      const camera = enRouteKey(e);
      if (!camera) return;
      e.preventDefault();
      enRouteKeys.current.choose(camera);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  /** Back to Map at once with the journey over or handed to a diorama: no camera of the journey's to ease into. */
  const flattenEnRoute = () => {
    globeRef.current?.setEnRouteCamera("map", true);
    setChosen("map");
  };
  const stopJourney = () => {
    journeyGeneration.current++;
    journeyHexRef.current = null;
    const j = journeyRef.current;
    journeyRef.current = null;
    window.clearInterval(journeyTimer.current);
    j?.dispose();
    const globe = globeRef.current;
    globe?.setDriver(null);
    globe?.setUserMove(null);
    globe?.setJourney(null, null);
    // Following (re)starts in Map: nothing heavy stays loaded once the journey is over.
    flattenEnRoute();
    setJourney(null);
  };
  const startJourney: World["startJourney"] = (flight, ready) => {
    stopJourney();
    // An airport, a search pick or a followed flight takes the map away from My location: the address follows the map again (one-sheet grill, 17).
    globeRef.current?.freezeAddress(false);
    journeyHexRef.current = flight.hex;
    const generation = journeyGeneration.current;
    void Promise.all([source(), sky()])
      .then(([feedSource, sharedSky]) => {
      if (generation !== journeyGeneration.current) return;
      const j = new Journey(feedSource, flight, sharedSky);
      journeyRef.current = j;
      // The panel's figures, four times a second, timed by the feed's clock (the fixture's runs fast).
      ready?.();
      const refresh = () => setJourney((prev) => {
        const next = j.status(sharedSky.clock() * 1000);
        return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
      });
      journeyRefresh.current = refresh;
      refresh();
      journeyTimer.current = window.setInterval(refresh, 250);
    })
      .catch((error: unknown) => console.error("atc: the journey failed to start", error));
  };
  const journeyToMap: World["journeyToMap"] = (view, at, now) => {
    const j = journeyRef.current;
    const globe = globeRef.current;
    if (!j || !globe) return;
    // The map leads from here, but the chrome stays the diorama's until the map is what shows (showMap).
    leadRef.current = { by: "map", armed: false, land: false };
    globe.handBack(view);
    j.toMap(view, at, now);
    // A 3D camera picked in the origin's Diorama takes over from here, as the flight leaves it (mapCamera),
    // starting flat: the flight is in the origin's Handover band.
    globe.startEnRoute();
    globe.setEnRouteCamera(mapCamera(j.stage, enRouteRef.current));
    globe.setDriver((frame) => {
      const steer = j.mapView(frame);
      if (!steer) return;
      // The 3D view frames the flight itself, from the same fix, eased into the journey's own shot as far as
      // the Handover asks; the journey's lines lie on the flight's true ground track then.
      if (globe.steerEnRoute(steer.fix, steer.view, steer.frame, frame)) globe.setJourney(j.hex, j.features(null, steer.frame));
      else {
        globe.followView(steer.view, steer.frame);
        globe.setJourney(j.hex, j.features(steer.view, steer.frame));
      }
      // The card cites what the map was just given, in the same task: not a timer's tick later.
      if (j.citeChanged()) flushSync(journeyRefresh.current);
    });
    // A drag or a wheel on the map takes the camera back, and ends the journey there.
    globe.setUserMove(stopJourney);
  };
  const journeyLanded = () => {
    journeyRef.current?.landed();
    globeRef.current?.setDriver(null);
    globeRef.current?.setUserMove(null);
    // The destination's diorama has the camera: the map under it is flat again.
    flattenEnRoute();
  };
  useEffect(
    () => () => {
      // A start still waiting for the feed source must not build its journey once the page is gone.
      journeyGeneration.current++;
      window.clearInterval(journeyTimer.current);
      window.clearTimeout(noticeTimer.current);
    },
    [],
  );
  // resume
  /** The follow the address the page opened on asks for (follow-link.ts): read once, before anything writes the address. */
  const resumeRef = useRef<FollowLink | null | undefined>(undefined);
  const readResume = () => {
    if (resumeRef.current === undefined) resumeRef.current = readFollow(window.location.href);
  };
  const takeResume = () => {
    readResume();
    const resume = resumeRef.current ?? null;
    resumeRef.current = null;
    return resume;
  };
  // Read as the page mounts, unless the Diorama's own effects (which run first) have taken it already. A follow= that
  // names no flight to follow goes from the address then, so no later `flight=` is read as a Resume's.
  useEffect(() => {
    readResume();
    const clean = strayFollow(window.location.href);
    if (clean) pageAddress().write(clean);
  }, []);
  const resumeCameraRef = useRef<ResumeCamera | null>(null);
  const [resumeNote, setResumeNote] = useState<string | null>(null);
  const resumeFailed = (name: string, kind: ResumeMiss) => {
    setResumeNote(resumeNotice(name, kind));
    if (kind === "gone") pageAddress().write(withFollow(window.location.href, null));
  };
  // The address names the followed flight and its camera while the Journey is on the map (a reload or a fresh open
  // follows it again: in a Diorama it is on the ground, which the feed's lookup does not find), and lets go of both
  // once it is not. Written again on an airport switch, which rewrites `flight=`.
  const followedRef = useRef(false);
  const followedName = journey?.stage === "map" ? journey.callsign : null;
  useEffect(() => {
    if (followedName) {
      followedRef.current = true;
      pageAddress().write(withFollow(window.location.href, { flight: followedName, camera: enRoute }));
    } else if (followedRef.current) {
      followedRef.current = false;
      pageAddress().write(withFollow(window.location.href, null));
    }
  }, [followedName, enRoute, airport.code]);
  // /resume
  // /journey

  /** A tap on the map, at an aircraft or at none: whether the map selects that (null lets go). Read by the map through a ref, as it is made once. */
  const tapRef = useRef<(id: string | null) => boolean>(() => true);
  useEffect(() => {
    tapRef.current = (id) => {
      // The map's own selection, not its card: a tap just after a pick comes before the map's next draw tells the page.
      if (id === null) return sheet.mapTap(tapFlightOf(globeRef.current?.selected ?? null, journeyHexRef.current));
      // Picked while another is followed, it has no card to raise the Sheet for.
      if (journeyHexRef.current === null) sheet.picked();
      return true;
    };
  });

  // The world map, made once: a theme switch restyles it in place, so its camera survives. An address
  // that names a map view (`#map=`) opens on the map; otherwise the page opens on the diorama.
  useEffect(() => {
    const container = mapRef.current;
    if (!hasWebGL2 || !container) {
      mapStart.settle();
      return;
    }
    let stopped = false;
    // Before anything else, and whenever the address is edited until the map is made: a #map= with a part that is
    // not a finite number (a hidden tab once wrote NaN there) is dropped at once, not once the map is there, and one
    // that names a view has the map made at once.
    const readHash = () => {
      const { pathname, search, hash } = window.location;
      const opening = openingHash(hash);
      if (opening.hash !== hash) pageAddress().write(`${pathname}${search}${opening.hash}`);
      if (opening.named) mapStart.makeDue();
      return opening.named;
    };
    queueMicrotask(() => stopped || readHash());
    window.addEventListener("hashchange", readHash);
    let settleTimer = 0;
    let globe: GlobeMap | null = null;
    let loadTimer = 0;
    (async () => {
      // With the diorama leading, the map's code is not fetched, nor the map made, until the model is drawn:
      // it is a third of the page's script, and nothing of it shows before then.
      await mapStart.due;
      if (stopped) return;
      const { GlobeMap } = await import("@/lib/globe/globe-map");
      if (stopped) return;
      const params = new URLSearchParams(window.location.search);
      const fixture = params.has("fixture");
      // The map's LIVE dot: a fixture's as the diorama's; live, held current until the map reads aircraft.
      startFeed(Date.now(), fixture ? fixtureFeed(params.get("feed")) : { hold: true }, "map");
      // Read before the map starts: it writes its own view into the address straight away, and from here listens to it itself.
      const named = readHash();
      window.removeEventListener("hashchange", readHash);
      // `?fps=hold` keeps a 3D camera on software GL, which the e2e sw and live lanes draw with at a few frames a second (e2e/support/lanes.ts holdsFrames).
      globe = new GlobeMap(container, { theme: themeRef.current, airport: airportRef.current, fixture, holdFrameRate: params.get("fps") === "hold", autoCanStepDown: () => graphics().canStepDown, pixelCap: () => graphics().settings.pixelRatio });
      globeRef.current = globe;
      graphics().setBusy("map", true);
      const loaded = () => graphics().setBusy("map", false);
      globe.onceIdle(loaded);
      loadTimer = window.setTimeout(loaded, MAP_LOAD_MS);
      // The 3D view gave way to Map by itself: the card says so for a while, and shows Map picked.
      globe.setEnRouteFallback((notice) => fallbackRef.current(notice));
      setGlobeReady(true);
      // Live, the map reads its regions into the page's one tracker and draws from it.
      if (!fixture) {
        const made = globe;
        void sky()
          .then((sharedSky) => {
            if (!stopped) made.setSky(sharedSky);
          })
          .catch((error: unknown) => console.error("atc: the map's sky failed to start", error));
      }
      globe.addRoutes(mapRoutesRef.current);
      globe.setFilters(filtersRef.current);
      globe.setSelectionListener((flight) => {
        setMapFlight(flight);
        setMapLinked(globeRef.current?.linkedId ?? null);
      });
      globe.setTap((id) => tapRef.current(id));
      // The selected aircraft is kept clear of the Sheet, as the followed one is on a phone, between it and the top bar.
      // At Full, which covers the view, of what Half would cover.
      const sheetRect = () => {
        const box = covered({ ...frameRef.current, height: frameRef.current.height === "full" ? "half" : frameRef.current.height }, { width: container.clientWidth, height: container.clientHeight });
        return box && new DOMRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
      };
      globe.setCardRect(sheetRect);
      // A followed one stays in the strip of map the Sheet leaves: under the top bar and above the Sheet, or beside the docked panel.
      globe.setFrameBand(() => {
        const free = freeStrip(frameRef.current, { width: container.clientWidth, height: container.clientHeight });
        const box = container.getBoundingClientRect();
        return new DOMRect(box.left + free.left, box.top + free.top, free.right - free.left, free.bottom - free.top);
      });
      if (named) {
        // A link's flight is selected on the map once the traffic shows it, and taken out of the address so the diorama does not go looking for it too.
        const wanted = asksToFollow(params) ? null : params.get(FLIGHT_PARAM)?.trim();
        if (wanted) {
          globe.selectCallsign(wanted);
          pageAddress().drop(FLIGHT_PARAM);
        }
        leadRef.current = { by: "map", armed: true, land: false };
        setOnMap(true);
        container.style.visibility = "visible";
      }
      // The Diorama's next frame puts the map on its camera and settles it (handOver); with none drawn, this does.
      settleTimer = window.setTimeout(() => mapStart.settle(), MAP_SETTLE_MS);
    })().catch((error: unknown) => {
      console.error("atc: map failed to start", error);
      if (stopped) return;
      if (!globeRef.current) setMapFailed(true);
      mapStart.settle();
    });
    return () => {
      stopped = true;
      window.removeEventListener("hashchange", readHash);
      window.clearTimeout(settleTimer);
      mapStart.unsettle();
      if (globeRef.current === globe) globeRef.current = null;
      setGlobeReady(false);
      window.clearTimeout(loadTimer);
      graphics().setBusy("map", false);
      globe?.dispose();
    };
  }, [hasWebGL2, sky, mapStart, frameRef]);

  // The frames are judged afresh wherever what they draw changes: the map made, another theme, another camera.
  useEffect(() => {
    graphics().restart();
  }, [theme, globeReady, onMap, enRoute]);

  useEffect(() => {
    themeRef.current = theme;
    globeRef.current?.setTheme(theme);
  }, [theme]);

  // alerts: "in view" is the map's view while the map leads, else the airport on show
  const inArea = useCallback((latitude: number, longitude: number) => {
    const globe = globeRef.current;
    if (leadRef.current.by === "map" && globe) return inBounds(globe.viewBounds(), latitude, longitude);
    const [x, y] = toLocal(airportRef.current, latitude, longitude);
    return Math.hypot(x, y) <= MAX_RANGE_M;
  }, []);
  const alerts = useAlerts(inArea);
  // /alerts

  usePageLayers();

  const radar = useRadar();
  const radarFrame = radar.frame;
  useEffect(() => {
    if (globeReady) globeRef.current?.setRadar(radarFrame);
  }, [radarFrame, globeReady]);

  const chooseTheme = (next: ThemeKey) => {
    setTheme(next);
    // Keep the address in step, so a reload or a shared link opens on the same style.
    const url = new URL(window.location.href);
    if (next === "light") url.searchParams.delete("theme");
    else url.searchParams.set("theme", next);
    pageAddress().write(url);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEMES[next].background);
  };

  const chooseFilters = (next: Filters) => {
    filtersRef.current = next;
    setFilters(next);
    globeRef.current?.setFilters(next);
    // Kept in the address, so a reload or a shared link carries the same view of the traffic.
    pageAddress().write(withFilters(window.location.href, next));
  };

  /**
   * Switches the airport on show. A pick (the picker, or a search result elsewhere, with `flight` to
   * select there once it is in the feed, as `?flight=`) flies the map there, landing once the new
   * diorama has loaded; a landing, the map already coming down onto it, just switches.
   */
  const chooseAirport = (code: Airport["code"], flight?: string, how: "pick" | "landing" = "pick") => {
    const next = airportByCode(code);
    if (!next || next.code === airportRef.current.code) return;
    airportRef.current = next;
    const globe = globeRef.current;
    globe?.freezeAddress(false);
    globe?.setAirport(next);
    globe?.setGuide(null);
    if (how === "pick") sheet.tuck();
    if (globe && how === "pick") {
      leadRef.current = { by: "map", armed: false, land: true };
      setOnMap(true);
      globe.flyToward(next);
    }
    const url = withAirport(window.location.href, code);
    if (flight) url.searchParams.set(FLIGHT_PARAM, flight);
    else url.searchParams.delete(FLIGHT_PARAM);
    pageAddress().write(url);
    setAirport(next);
    setSwitched(true);
  };

  const world: World = { mapStart, mapFailed, addMapRoutes, quality, globeRef, leadRef, mapRef, setLead, onMap, source, sky, journeyRef, journey, journeyHexRef, startJourney, stopJourney, journeyToMap, journeyLanded, showMap: setOnMap, radar, alerts, mapFlight, mapLinked, globeReady, sheet, enRoute, chooseEnRoute, enRouteNotice, resume: { take: takeResume, cameraRef: resumeCameraRef, failed: resumeFailed, note: resumeNote, dismiss: () => setResumeNote(null) } };
  return (
    <main data-theme={theme} data-on-map={onMap || undefined} className="@container/page relative h-dvh w-full overflow-clip bg-paper font-sans text-ink">
      {/* The world map, under the diorama; shown once the page knows which of the two leads. MapLibre's
          stylesheet makes its container position: relative, so it fills a positioned box rather than being one. */}
      {/* Isolated, so MapLibre's controls (z-index 2) stay under the diorama while it leads. */}
      {/* Inert while the diorama is what shows: the map under it would otherwise hold five tab stops (its canvas and the credit line) and stay in the accessibility tree. */}
      <div className="absolute inset-0 isolate" inert={!onMap}>
        <div ref={mapRef} className="size-full" style={{ visibility: "hidden" }} role="region" aria-label="World map of live air traffic" />
      </div>
      <Viewer key={airport.code} airport={airport} theme={theme} onTheme={chooseTheme} onAirport={chooseAirport} filters={filters} onFilters={chooseFilters} focusPicker={switched} world={world} hasWebGL2={hasWebGL2} />
    </main>
  );
}

/** The map is made this long after the page at the latest, ms, whether or not the model is drawn by then. */
const MAP_DUE_MS = 6000;
/** And otherwise this long after the model is, ms. */
const MAP_AFTER_MS = 500;
/** The map's own start (its style, its first tiles) is given this long at the most before the frames are judged, ms. */
const MAP_LOAD_MS = 10_000;

/** A map made while no Diorama is drawn to settle it (MapStart) is taken as settled after this, ms. */
const MAP_SETTLE_MS = 1000;
/** A pick of another airport made before the map is there waits for it this long at the most, ms, then switches without the flight. */
const PICK_WAIT_MS = 3000;

/** The Diorama's pick before its first frame. */
const NO_PICK: ChromeState["pick"] = { id: null, card: false, link: false };

const chooseQuality = (choice: GraphicsChoice) => graphics().choose(choice);

interface ViewerProps {
  airport: Airport;
  theme: ThemeKey;
  onTheme: (theme: ThemeKey) => void;
  onAirport: (code: Airport["code"], flight?: string, how?: "pick" | "landing") => void;
  filters: Filters;
  onFilters: (filters: Filters) => void;
  focusPicker: boolean;
  world: World;
  hasWebGL2: boolean;
}

function Viewer({ airport, theme, onTheme, onAirport, filters, onFilters, focusPicker, world, hasWebGL2 }: ViewerProps) {
  const { globeRef, leadRef, mapRef, setLead, onMap, source, sky, journeyRef, journey, journeyHexRef, radar, alerts, mapFlight, mapLinked, globeReady, sheet } = world;
  const feedAlerts = alerts.feed;
  const viewAlerts = alerts.view;
  /** The layer holding the diorama and everything pinned to it, faded in over the map as the camera closes on the airport. */
  const stageRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const tagRef = useRef<HTMLDivElement>(null);
  const beaconRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<AirportScene | null>(null);
  const sheetFrame = sheet.frameRef;
  const leaderRef = useRef<SVGLineElement>(null);
  const pickedRef = useRef<string | null>(null);
  /** The journey's flight as this diorama last drew it, for the card to keep while the feed has lost the aircraft: kept across a scene rebuilt for a theme. */
  const heldRef = useRef<HeldDrawn<TrafficEntry> | null>(null);
  /** The flight the page's own link picked (useSearch): its card was open before the reader did anything. */
  const linkedRef = useRef<string | null>(null);
  // A diorama made while a flight is followed on the map (one followed from the map, near its origin) opens on that flight, as the origin's does when it climbs out.
  useEffect(() => {
    const j = journeyRef.current;
    if (j?.stage === "map") pickedRef.current = j.hex;
  }, [journeyRef]);
  /** What the draw loop drew last, live or replayed: the search reads it. */
  const entriesRef = useRef<TrafficEntry[]>([]);
  /** The camera, kept here so a theme switch (a new scene) opens on the same view; null is the framed view. */
  const viewRef = useRef<OrbitView | null>(null);
  /**
   * A move under way (a button, Reset view): where to, and from where and when it began, which the
   * frame loop fills in on its first frame. A fixed time, so it lands on time at any frame rate.
   */
  const goalRef = useRef<{ to: OrbitView | "home"; from: OrbitView | null; start: number } | null>(null);
  /**
   * The aircraft the camera follows, how far back it follows from, and the bearing and tilt a button
   * asked for while following (null: keep whatever the view has).
   */
  const followRef = useRef<{
    id: string;
    distance: number;
    angle: Pick<OrbitView, "azimuthDeg" | "elevationDeg"> | null;
    /** A journey's camera: what still separates its aim (east, north, up, metres) from the shot's, dying away. */
    settle?: [number, number, number];
  } | null>(null);
  /** Set when the selection changes outside the frame loop, so the chrome catches up on the next frame. */
  const refreshRef = useRef(false);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const { mapStart, addMapRoutes, quality } = world;
  useEffect(() => {
    graphics().setBusy("model", status === "loading");
    if (status === "loading") return;
    // Once the first frames and the flight card are on the screen, not among them.
    const timer = window.setTimeout(mapStart.makeDue, MAP_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [status, mapStart]);
  const [column, setColumn] = useState(COLUMN_START);
  const [chrome, setChrome] = useState<ChromeState>({ counts: null, total: null, options: NO_OPTIONS, card: null, pick: NO_PICK, procedure: null, movements: null, clock: NO_CLOCK, following: false, moved: false, camera: "orbit", cameras: ["orbit"], replay: null, inView: null, airports: [] });
  /** The filters, read by the frame loop; a change of them has the chrome catch up on the next frame. */
  const filtersRef = useRef(filters);
  useEffect(() => {
    filtersRef.current = filters;
    refreshRef.current = true;
  }, [filters]);
  /** What was last seen of each aircraft by the filters, kept for the board, which lists flights after they leave the feed. */
  const seenRef = useRef(new Map<string, Subject>());
  const [nas, setNas] = useState<NasStatus | null | undefined>(undefined);
  const [traffic, setTraffic] = useState<Traffic | null>(null);
  /** Whether this airport's feed has answered once: until it has, and with nothing to read it from, the counts say so rather than "0 tracked". */
  const [heard, setHeard] = useState(false);
  // weather
  const weatherRef = useRef<LiveWeather>({ metar: null, sunAt: null, applied: null });
  const [metar, setMetar] = useState<Metar | null>(null);
  // /weather

  // path-pulse
  /**
   * Predicted paths and the airport's pulse, built with the traffic (so a theme switch keeps what has
   * been seen) and fed by the frame loop.
   */
  const opsRef = useRef<PathPulse | null>(null);
  const [ops, setOps] = useState<OpsView | null>(null);
  useEffect(() => {
    if (!traffic) return;
    let stopped = false;
    const airportClock = clockFormat(airport.timeZone);
    const format = (t: number) => airportClock.format(new Date(t * 1000));
    (async () => {
      const [{ PathPulse }, { replayPulse }, procedures] = await Promise.all([
        import("@/lib/path-pulse"),
        import("@/lib/pulse-replay"),
        // The published approaches and SIDs; without them the air legs are the extended centreline.
        import("@/lib/procedure-data").then(({ loadProcedures }) => loadProcedures(airport)),
      ]);
      if (stopped) return;
      const { sequence } = traffic;
      if (!sequence?.length) {
        opsRef.current = new PathPulse(traffic.map, { since: traffic.clock() - PLAYBACK_DELAY, format, procedures });
        return;
      }
      // As if the page had been open for the whole recording: the board and pulse show what happened in it.
      const pulse = new PathPulse(traffic.map, { since: sequence[0].time - PLAYBACK_DELAY, format, procedures });
      replayPulse(pulse, sequence, traffic.map, airport);
      opsRef.current = pulse;
    })().catch((error: unknown) => console.error("atc: predicted paths failed to start", error));
    return () => {
      stopped = true;
      opsRef.current = null;
    };
  }, [traffic, airport]);
  // /path-pulse

  // cameras
  /**
   * The camera mode (tower, chase, threshold, cockpit) and the ease in and out of it. The orbit's own
   * view stays in viewRef the whole time, so leaving a mode goes back to where the reader was.
   */
  const rigRef = useRef(new CameraRig());
  const chooseCamera = (mode: CameraMode) => {
    rigRef.current.set(mode);
    goalRef.current = null;
    refreshRef.current = true;
  };

  /** Reset view in a mode goes back to the orbit, and does nothing else. */
  const leaveCamera = (): boolean => {
    if (!rigRef.current.active) return false;
    chooseCamera("orbit");
    return true;
  };
  /**
   * In a mode the view buttons and keys look around in it, eased, and never leave it (only the Orbit
   * button, Reset view and Escape do). True when the step was the mode's.
   */
  const lookInMode = (step: ModeLook): boolean => {
    const rig = rigRef.current;
    if (rig.mode === "orbit") return false;
    rig.lookBy(step, true);
    refreshRef.current = true;
    return true;
  };
  // Escape anywhere on the page goes back to the orbit, once there is no layer for it to close.
  useCameraLayer(
    () => rigRef.current.mode !== "orbit",
    () => {
      rigRef.current.set("orbit");
      goalRef.current = null;
      refreshRef.current = true;
    },
  );
  // /cameras

  // A link's camera (`?camera=drone`) is taken up once the flight it follows is selected (`?flight=` is dropped when it is), if the mode is on offer by then.
  const takeUpCamera = useRef(chooseCamera);
  useEffect(() => {
    takeUpCamera.current = chooseCamera;
  });
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const want = MODES.find((m) => m === params.get("camera"));
    if (!want) return;
    if (want !== "orbit" && (params.has(FLIGHT_PARAM) || !chrome.cameras.includes(want))) return;
    takeUpCamera.current(want);
    pageAddress().drop("camera");
  }, [chrome.cameras, chrome.card?.id]);
  // Not for ever: a camera that never became available is dropped from the address, so it does not surprise a later pick.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      pageAddress().drop("camera");
    }, CAMERA_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, []);

  // share
  /** The flight a share link names, by its hex and the name the link carries: the map's selection where the map leads, else the Diorama's card. */
  const sharedFlight = (): { id: string; name: string } | null => {
    // A followed flight is shared followed, with its camera (follow-link.ts).
    if (journey) return { id: journey.hex, name: journey.callsign };
    if (onMap) return mapFlight ? { id: mapFlight.id, name: mapFlight.callsign ?? mapFlight.id.toUpperCase() } : null;
    return chrome.card?.callsign ? { id: chrome.card.id, name: chrome.card.callsign } : null;
  };
  /** A link to the view as it is: the map's position when the map leads, else the airport with the selected flight and camera. */
  const shareThisView = () => {
    const globe = globeRef.current;
    const flight = sharedFlight()?.name ?? null;
    // After My location the address is frozen on the place before it: a flight is shared with no map position, else that earlier place (one-sheet grill, 18).
    // Otherwise the camera the address carries (from an En-route 3D camera the journey's flat shot), now rather than as last written.
    const frozen = !!globe?.addressFrozen;
    const view = !onMap ? null : frozen ? (flight ? null : parseMapHash(window.location.hash)) : globe ? mapHashOf(globe.addressCamera) : parseMapHash(window.location.hash);
    // Whichever it is, none within Overhead's widest circle of a position read: the rule the address is written by (shareableMap).
    const map = shareableMap(view, lastFixRef.current);
    const link = shareLink(window.location.href, { airport: airport.code, theme, flight, camera: chrome.camera, filters, map, follow: journey?.stage === "map" ? world.enRoute : null }).href;
    return stripPosition(link, lastFixRef.current);
  };
  // /share

  // map-select
  /**
   * Follow the flight selected on the map, gate to gate: the same journey the diorama's Follow starts,
   * with the map in charge of the camera from the first frame (the flight is already in the air). Its
   * origin is the route's, where that is a built airport, else the built airport nearest the aircraft.
   */
  const followMapFlight = (on: boolean) => {
    const globe = globeRef.current;
    const flight = mapFlight;
    if (!on) {
      world.stopJourney();
      return;
    }
    const hex = flight && readHex(flight.id);
    const at = globe?.selectedAt;
    if (!globe || !flight || !hex || !at || flight.lostAt !== null) return;
    // The card's route already fits what the aircraft is doing (route-fit.ts); its origin, or a stand-in that is never its destination.
    const { origin, originKnown, landHere } = mapFollowOrigin(flight.route, skyPoint(at, flight), AIRPORTS);
    const near = origin.code !== airport.code && landHere;
    world.startJourney({ hex, callsign: flight.callsign ?? hex.toUpperCase(), origin, route: flight.route, originKnown }, () => {
      // The page's diorama is the origin's while the flight is still near it, as it is when a flight climbs out of its own: the map's camera and the diorama's metres then agree.
      if (near) onAirport(origin.code, undefined, "landing");
      world.journeyToMap(globe.view, airportByCode(globe.airportCode) ?? origin, performance.now());
      // A Resume's flight goes back into the camera it was followed in.
      const resumed = world.resume.cameraRef.current;
      if (resumed && (resumed.hex === hex || resumed.name === flight.callsign?.toUpperCase())) {
        world.resume.cameraRef.current = null;
        if (resumed.camera !== "map") world.chooseEnRoute(resumed.camera);
      }
    });
  };

  // The map can take the camera for a flight the search found: leading already, or with the diorama there to hand
  // over from (toMap), made or still to be (MapStart). The search offers "Follow on map" on this.
  const mapFollows = onMap ? globeReady : status === "ready" && !world.mapFailed;
  /**
   * A flight the search found anywhere, out of range of a built airport: the map takes the camera (as a
   * pick of another airport has it), flies to the flight and selects it once its traffic shows it; the
   * flight is then followed as the map card's Follow does (followMapFlight), from wherever it is.
   */
  const soughtRef = useRef<FlightIdentity | null>(null);
  const soughtTimerRef = useRef(0);
  const followOnMap = (flight: FlightAnswer, summary: RemoteSummary) => mapStart.whenSettled(() => {
    const globe = globeRef.current;
    globe?.freezeAddress(false);
    // As toMap needs: with the diorama leading, its scene to hand the camera over from.
    if (!globe || !mapFollows || (leadRef.current.by === "scene" && !sceneRef.current)) return;
    world.stopJourney();
    if (leadRef.current.by === "scene") toMap();
    const sought: FlightIdentity = { hex: flight.hex, callsign: summary.selectBy };
    globe.flyToFlight({ ...sought, latitude: flight.latitude, longitude: flight.longitude });
    soughtRef.current = sought;
    // Selected later than this (the reader's own click on it, say), it is not followed on the search's behalf.
    window.clearTimeout(soughtTimerRef.current);
    soughtTimerRef.current = window.setTimeout(() => {
      if (soughtRef.current === sought) soughtRef.current = null;
    }, FOUND_WAIT_MS);
  });
  useEffect(() => () => window.clearTimeout(soughtTimerRef.current), []);
  // Every render, as actionsRef is kept: followMapFlight is made anew each render.
  useEffect(() => {
    const sought = soughtRef.current;
    const step = soughtStep(sought, mapFlight, !!globeRef.current?.selectedAt);
    if (step === "drop") soughtRef.current = null;
    if (step === "follow") {
      soughtRef.current = null;
      followMapFlight(true);
    }
    // Selected before the map draws it: looked at again every so often, without a render, until it is drawn
    // (then followed) or the search's wait ends (the timer above lets go of it). A new selection reruns this.
    if (step !== "wait") return;
    const timer = window.setInterval(() => {
      if (soughtRef.current !== sought) window.clearInterval(timer);
      else if (globeRef.current?.selectedAt) {
        window.clearInterval(timer);
        soughtRef.current = null;
        followMapFlight(true);
      }
    }, FOUND_RETRY_MS);
    return () => window.clearInterval(timer);
  });
  // /map-select

  // journey
  /**
   * The reader's own acts end a journey, and only they do (journey-release.ts): every place that lets go of
   * the follow on the reader's behalf calls this beside it. A follow cleared for any other reason leaves the
   * journey running, and the frame loop puts the follow back.
   */
  const letGo = (action: ReaderAction) => {
    if (releasesJourney(action, journeyHexRef.current)) world.stopJourney();
  };
  /**
   * The reader's act that lets go of the followed flight (all but a few of the places that clear the follow): the follow goes, unless it is
   * on `keepId`'s flight, and the journey goes with it as letGo says. The follow cleared for any other reason is a plain write, and says why.
   */
  const clearFollow = (action: ReaderAction, keepId: string | null = null) => {
    letGo(action);
    if (followRef.current?.id !== keepId) followRef.current = null;
  };
  // /journey

  /** A search pick made on the map, run once the diorama has taken the lead (the map's frames would undo it before then). */
  const pendingRef = useRef<(() => void) | null>(null);
  // my-location
  /** Where My location's "Back to" goes: the airport whose Diorama it left, or the followed flight whose camera it set aside. */
  const [backTo, setBackTo] = useState<{ kind: "airport"; label: string } | { kind: "flight"; label: string; /** The flight's id, and whether its journey was on the map. */ id: string; onMap: boolean } | null>(null);
  /** "Back to" a flight only while it is the one followed: a journey since ended, or another started, has no way back to it. */
  const stillFollowed = (id: string, onMap: boolean, hex: string | null) => (onMap ? hex === id : hex === null || hex === id);
  const backToNow = backTo?.kind === "flight" && !stillFollowed(backTo.id, backTo.onMap, journey?.hex ?? null) ? null : backTo;
  /** A flight followed in a Diorama, set aside by My location: where, its follow and the camera mode, for "Back to" it. */
  const parkedFollowRef = useRef<{ airport: string; follow: NonNullable<typeof followRef.current>; mode: CameraMode } | null>(null);
  // /my-location

  // Back and Escape let go of a picked flight, on the map or in the Diorama; a followed one's card is no layer, so neither ends a Journey.
  // Another flight picked on the map while one is followed has no card: the Journey's stands. While My location has set it aside, Overhead's picks have theirs.
  const mapPick = journey && backToNow?.kind !== "flight" ? null : (mapFlight?.id ?? null);
  const letGoOfPick = () => {
    if (onMap) {
      if (mapPick !== journeyHexRef.current) globeRef.current?.select(null);
    }
    // Followed since the card was last told of (a frame ago): not let go of.
    else if (pickedRef.current !== (followRef.current?.id ?? journeyHexRef.current)) {
      pickedRef.current = null;
      refreshRef.current = true;
    }
  };
  useCardLayer(
    onMap ? { id: mapPick, ...cardOf({ pick: mapPick, linked: mapLinked, followed: journey?.hex ?? null }) } : chrome.pick,
    letGoOfPick,
  );

  /** A row of the movements list picks its aircraft, as a click on it in the scene does. */
  const selectFlight = (id: string, raise = true) => {
    pickedRef.current = id;
    clearFollow({ kind: "pick", id }, id); // journey
    refreshRef.current = true;
    if (raise) sheet.picked();
  };

  /**
   * Follow the selected flight: the camera eases to it and keeps it in the middle of the free area. A
   * flight leaving this airport is followed gate to gate: out of the diorama, across the map, and into its
   * destination's diorama when that is built.
   */
  const follow = (on: boolean) => {
    const id = chrome.card?.id;
    if (on && id) {
      followRef.current = { id, distance: Math.min(sceneRef.current?.currentView.distance ?? Infinity, FOLLOW_DISTANCE), angle: null };
      pickedRef.current = id;
    } else {
      clearFollow({ kind: "unfollow" }); // journey: Follow toggled off lets go of the journey's flight
    }
    // journey
    const card = chrome.card;
    const hex = card && readHex(card.id);
    if (on && card && hex && (card.direction === "outbound" || (!card.route && card.state === "departing"))) {
      world.startJourney({ hex, callsign: card.callsign, origin: airport, route: card.route });
    } else if (on && id) {
      // Following another flight lets go of the journey's.
      letGo({ kind: "follow", id });
    }
    // /journey
    goalRef.current = null;
    refreshRef.current = true;
    // The toggle answers at once; the frame loop's next refresh agrees with it.
    setChrome((prev) => ({ ...prev, following: followRef.current !== null }));
  };

  /** The buttons' moves, eased from wherever the view is (or is already heading). */
  const nudge = (step: (v: OrbitView) => OrbitView) => {
    const scene = sceneRef.current;
    // Easing back from a mode, the orbit's view is not the reader's to move yet.
    if (!scene || rigRef.current.active) return;
    const followed = followRef.current;
    if (followed) {
      // The frame loop eases a followed view, so the button changes what it eases toward.
      const v = step({ ...scene.currentView, distance: followed.distance, ...followed.angle });
      followed.distance = v.distance;
      followed.angle = { azimuthDeg: v.azimuthDeg, elevationDeg: v.elevationDeg };
      refreshRef.current = true;
      return;
    }
    const to = goalRef.current?.to;
    goalRef.current = { to: step(to === undefined ? scene.currentView : to === "home" ? scene.homeView : to), from: null, start: 0 };
    refreshRef.current = true;
  };
  // globe
  /**
   * Hands the camera back to the map, where the diorama lets go: the map carries on from the same view.
   * Camera modes and the replay are the diorama's, so the orbit and the live picture come back first. `keepFollow`: My location sets a
   * followed flight aside rather than letting go of it (one-sheet grill, 3).
   */
  const toMap = (keepFollow = false) => {
    const globe = globeRef.current;
    const scene = sceneRef.current;
    if (!globe || !scene) return;
    leaveCamera();
    traffic?.replay.goLive();
    // Asked for only by the reader's zoom out (outToMap), which a followed flight refuses: a journey still here has no follow left to keep, and the reader is leaving the diorama.
    if (!keepFollow) clearFollow({ kind: "slide" }); // journey
    setLead("map");
    goalRef.current = null;
    globe.handBack(scene.currentView);
    refreshRef.current = true;
  };
  /**
   * A Resume (follow-link.ts): once the map can take the camera, the flight the address follows is looked up on the
   * feed and followed again as a flight the search found is (followOnMap), in its camera; gone from the feed, the page
   * says so and stays where it opened, on the map where the flight last was when the address carries that.
   */
  // What the Resume's lookup, answered later, acts on: the latest render's, not the one that asked.
  const latestRef = useRef({ followOnMap, world, airport: airport.code });
  useEffect(() => {
    latestRef.current = { followOnMap, world, airport: airport.code };
  });
  /** This Diorama is still the page's: an airport switch (the reader's) makes another, and the Resume is let go. */
  const liveRef = useRef(true);
  useEffect(() => {
    liveRef.current = true;
    return () => {
      liveRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (!mapFollows) return;
    const resume = latestRef.current.world.resume.take();
    if (!resume) return;
    void lookupFollowed(resume.flight).then((found) => {
      const { followOnMap: follow, world: now, airport: here } = latestRef.current;
      // The reader followed another flight, or picked another airport, while the feed was asked: theirs wins.
      if (!liveRef.current || now.journeyHexRef.current !== null) return;
      if (found.kind !== "found") return now.resume.failed(resume.flight, found.kind);
      const waiting: ResumeCamera = { name: resume.flight, hex: found.flight.hex, camera: resume.camera };
      now.resume.cameraRef.current = waiting;
      follow(found.flight, remoteSummary(found.flight, here));
      // Found, but never drawn on the map for followOnMap to follow (its search lets go after FOUND_WAIT_MS): said so,
      // not as gone from the feed, which answered for it. The address keeps the follow, so a reload asks again.
      window.setTimeout(() => {
        const later = latestRef.current.world;
        if (later.resume.cameraRef.current !== waiting) return;
        later.resume.cameraRef.current = null;
        if (later.journeyHexRef.current === null) later.resume.failed(resume.flight, "unshown");
      }, FOUND_WAIT_MS + RESUME_GRACE_MS);
    });
  }, [mapFollows]);
  // my-location
  /**
   * My location and Overhead (one-sheet grill, PR 2). The position is in memory only, here and in the map. The tap
   * freezes the address on the place before it (GlobeMap.freezeAddress) until an airport, a search pick or a followed
   * flight takes the map away; a share link leaves the position out (shareThisView). From a Diorama the map goes out
   * over the reader with "Back to <airport>"; a followed flight on the map stays followed, its camera set aside until
   * "Back to <flight>".
   */
  const [overheadOpen, setOverheadOpen] = useState(false);
  const overheadRef = useRef(false);
  useEffect(() => {
    overheadRef.current = overheadOpen;
  }, [overheadOpen]);
  const [radius, setRadius] = useState<RadiusMi>(DEFAULT_RADIUS_MI);
  const [overheadSky, setOverheadSky] = useState<{ aircraft: ReturnType<GlobeMap["aircraftNow"]>; inView: boolean; at: number }>({ aircraft: [], inView: true, at: 0 });
  /** The name "Back to" gives a followed flight: its callsign as the card or the journey has it. */
  const flightLabel = (id: string) => (journey?.hex === id ? journey.callsign : chrome.card?.id === id ? chrome.card.callsign : null) ?? id.toUpperCase();
  /**
   * Out to the map over the reader. A flight followed on the map keeps its journey, its camera (Map or a 3D one) set aside; one followed in a
   * Diorama keeps its follow and camera mode, set aside, while the map goes out (one-sheet grill, 3). "Back to" is offered only for what moved.
   */
  const goHere = (fix: Fix) =>
    mapStart.whenSettled(() => {
      const globe = globeRef.current;
      const scene = sceneRef.current;
      if (!globe || (leadRef.current.by === "scene" && !scene)) return;
      // My location goes live (one-sheet grill, 22).
      traffic?.replay.goLive();
      globe.freezeAddress(true);
      const j = journeyRef.current;
      if (j?.stage === "map" && !globe.driverParked) {
        globe.parkDriver(true);
        globe.setUserMove(null);
        // A 3D camera gives way to the flat map over the reader; the one chosen stays chosen (world.enRoute) for "Back to".
        globe.setEnRouteCamera("map", true);
        setBackTo({ kind: "flight", label: flightLabel(j.hex), id: j.hex, onMap: true });
      } else if (leadRef.current.by === "scene" && scene) {
        const followed = followRef.current;
        if (followed) {
          parkedFollowRef.current = { airport: airport.code, follow: { ...followed }, mode: rigRef.current.mode };
          setBackTo({ kind: "flight", label: flightLabel(followed.id), id: followed.id, onMap: false });
          // The follow, and a journey with it, are set aside, not ended.
          toMap(true);
        } else {
          setBackTo({ kind: "airport", label: airport.code.toUpperCase() });
          toMap();
        }
      }
      globe.setHere(fix, radius * MILE_M, isRoughFix(fix.accuracyM) ? "rough" : "fix");
      globe.flyToHere();
    });
  const location = useMyLocation(goHere);
  const hereFix = location.state.kind === "on" ? location.state.fix : null;
  const hereLook = location.state.kind === "on" ? (location.state.lost ? "lost" : isRoughFix(location.state.fix.accuracyM) ? "rough" : "fix") : "fix";
  /** The last position read, kept in memory after Overhead closes, so a share link still leaves it out. */
  const lastFixRef = useRef<Fix | null>(null);
  useEffect(() => {
    if (hereFix) lastFixRef.current = hereFix;
    globeRef.current?.setHere(overheadOpen ? hereFix : null, radius * MILE_M, hereLook);
  }, [hereFix, overheadOpen, radius, hereLook, globeRef]);
  const tapMyLocation = () => {
    setOverheadOpen(true);
    sheet.setHidden(false);
    // On a phone, opening Overhead raises the Sheet to Half (one-sheet grill, 11).
    if (!sheet.docked && sheet.height === "tucked") sheet.settle("half");
    // A second press recenters (one-sheet grill, 24).
    if (hereFix) goHere(hereFix);
    else location.ask();
  };
  /** Closes Overhead. A followed flight set aside gets its camera back, as its "Back to" gives it: Overhead closed never stops a follow. */
  const closeOverhead = () => {
    setOverheadOpen(false);
    setBackTo(null);
    location.stop();
    const globe = globeRef.current;
    globe?.setHere(null);
    // A journey's camera on the map comes back, in the camera chosen for it.
    if (globe?.driverParked) {
      globe.parkDriver(false);
      globe.setUserMove(world.stopJourney);
      const j = journeyRef.current;
      if (j) globe.setEnRouteCamera(mapCamera(j.stage, world.enRoute));
    }
    // A Diorama's follow: the map comes back down onto its airport, and the follow and camera mode come back once it has landed.
    const parked = parkedFollowRef.current;
    parkedFollowRef.current = null;
    if (parked && parked.airport === airport.code && leadRef.current.by === "map" && stillFollowed(parked.follow.id, false, journeyRef.current?.hex ?? null)) {
      leadRef.current = { by: "map", armed: false, land: true };
      pendingRef.current = () => {
        pickedRef.current = parked.follow.id;
        followRef.current = { ...parked.follow };
        goalRef.current = null;
        if (parked.mode !== "orbit") chooseCamera(parked.mode);
        refreshRef.current = true;
        setChrome((prev) => ({ ...prev, following: true }));
      };
    }
  };
  const backFromHere = () => {
    const to = backToNow;
    closeOverhead();
    // The Diorama left: the map comes back down onto it, and hands over.
    if (to?.kind === "airport") leadRef.current = { by: "map", armed: false, land: true };
  };
  useOverheadLayer(overheadOpen, closeOverhead);
  useEffect(() => {
    if (!hereFix || !overheadOpen) return;
    const read = () => {
      const globe = globeRef.current;
      if (globe) setOverheadSky({ aircraft: globe.aircraftNow(), inView: globe.hereInView(), at: Date.now() });
    };
    read();
    const timer = window.setInterval(read, 2000);
    return () => window.clearInterval(timer);
  }, [hereFix, overheadOpen, globeRef]);
  const overheadProps = (): OverheadProps => {
    const all = hereFix ? overhead(hereFix, overheadSky.aircraft, radius) : [];
    const list = all.filter((o) => o.item.shown);
    const known = overheadSky.aircraft.filter((a) => a.shown);
    return {
      state: location.state,
      list,
      nearest: hereFix && !list.length ? nearestKnown(hereFix, known) : null,
      hidden: all.length - list.length,
      airport: hereFix ? nearestAirport(hereFix, AIRPORTS, radius) : null,
      radius,
      delayS: PLAYBACK_DELAY,
      inView: overheadSky.inView,
      onRecenter: () => globeRef.current?.flyToHere(),
      now: overheadSky.at,
      onRadius: setRadius,
      onRetry: location.ask,
      onSearch: () => sheet.open("search"),
      onShowAll: () => onFilters(NO_FILTERS),
      onAirport: (code) => {
        // Another airport: a flight set aside in this one's Diorama is not come back to.
        parkedFollowRef.current = null;
        closeOverhead();
        pickAirport(code);
      },
      onPick: (a) => {
        const globe = globeRef.current;
        globe?.select(a.id);
        globe?.frameWithHere(a);
      },
      onClose: closeOverhead,
    };
  };
  /** What the share panel says after My location (one-sheet grill, 18). */
  const shareNote = () => shareNoteFor(lastFixRef.current, sharedFlightNow());
  /** Where the flight the link names is as the panel opens: the journey's own fix when it is followed, else the map's traffic or the Diorama's drawn aircraft. */
  const sharedFlightNow = () => {
    const shared = sharedFlight();
    if (!shared) return null;
    const j = journeyRef.current;
    const followed = j?.hex === shared.id ? j.fix() : null;
    if (followed) return followed;
    if (onMap) return globeRef.current?.aircraftNow().find((a) => a.id === shared.id) ?? null;
    const drawn = entriesRef.current.find((e) => e.aircraft.id === shared.id);
    return drawn ? journeyFix(drawn, airport) : null;
  };
  // /my-location
  /**
   * The map, while it leads the camera; null while the diorama does. Asked for by the reader's own
   * controls, so a journey on the map lets go of the camera to them, as a drag on the map does.
   */
  const mapLeading = () => {
    if (leadRef.current.by !== "map") return null;
    if (journeyRef.current?.stage === "map") world.stopJourney();
    return globeRef.current;
  };
  /** Whether a zoom out by `factor` goes past the farthest the diorama goes, and so to the map. */
  const outToMap = (factor: number) => {
    const scene = sceneRef.current;
    return !!scene && !world.mapFailed && factor > 1 && !followRef.current && scene.currentView.distance >= scene.bounds.maxDistance * 0.999;
  };
  /** Out to the map, once it is there; not when the reader has moved off the farthest view by then. A wheel's stream of these takes nobody else's place. */
  const zoomOut = (factor: number) => {
    if (mapStart.waiting) return;
    mapStart.whenSettled(() => {
      if (leadRef.current.by === "scene" && outToMap(factor)) toMap();
    });
  };
  /** From the map, down into this airport's framed view, as Reset view does there. False when the map does not lead. */
  const landHere = (): boolean => {
    const globe = mapLeading();
    const scene = sceneRef.current;
    if (!globe || !scene) return false;
    globe.flyTo({ ...scene.homeView, distance: scene.bounds.maxDistance * 0.98 });
    return true;
  };
  const afterLanding = (pick: () => void) => {
    if (leadRef.current.by === "map" && landHere()) pendingRef.current = pick;
    else pick();
  };
  /**
   * A pick of another airport (the picker, a search result there) leaves the diorama for the map, which
   * flies there; a pick of this one, made on the map, lands on its diorama.
   */
  const pickAirport = (code: Airport["code"], flight?: string) => {
    // An airport, a search pick or a followed flight takes the map away from My location: the address follows the map again (one-sheet grill, 17).
    globeRef.current?.freezeAddress(false);
    // A pick that goes somewhere else lets the journey go; this airport again only lands the map on it (landHere lets go of a journey the map is leading).
    letGo({ kind: "airport", to: code, here: airport.code });
    if (code === airport.code) {
      landHere();
      return;
    }
    mapStart.whenSettled(() => {
      if (leadRef.current.by === "scene") toMap();
      onAirport(code, flight, "pick");
    }, PICK_WAIT_MS);
  };
  // /globe
  /** The view buttons and keys: in a mode they look around in it; on the map they move the map; zooming out past the diorama's farthest hands over to the map. */
  const zoomBy = (factor: number) => {
    if (lookInMode(lookKey({ kind: "zoom", factor }))) return;
    const globe = mapLeading();
    if (globe) globe.zoomBy(factor);
    else if (outToMap(factor)) zoomOut(factor);
    else nudge((v) => (sceneRef.current ? zoom(v, factor, sceneRef.current.bounds) : v));
  };
  const turnBy = (deg: number, tilt = 0) => {
    if (lookInMode(lookKey({ kind: "turn", deg, tilt }))) return;
    const globe = mapLeading();
    if (globe) globe.turn(deg);
    else nudge((v) => turn(v, deg, tilt));
  };
  /** The keyboard's way to do what the view buttons and drags do, once the model has focus. */
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const key = viewKey(e);
    if (!key) return;
    e.preventDefault();
    if (lookInMode(lookKey(key))) return;
    if (key.kind === "zoom") zoomBy(key.factor);
    else if (key.kind === "turn") turnBy(key.deg, key.tilt);
    else {
      // Sliding lets go of a followed flight, as a drag does, and of a journey.
      letGo({ kind: "slide" }); // journey
      if (followRef.current) follow(false);
      nudge((v) => (sceneRef.current ? panAlong(v, key.forward * v.distance * KEY_PAN, key.right * v.distance * KEY_PAN, sceneRef.current.bounds) : v));
    }
  };
  const resetView = () => {
    // From the map, back down into the diorama's framed view.
    if (landHere()) return;
    clearFollow({ kind: "reset", inMode: rigRef.current.active }); // journey
    if (leaveCamera()) {
      // Out of a mode straight to the framed view, in one ease.
      viewRef.current = null;
      return;
    }
    goalRef.current = { to: "home", from: null, start: 0 };
    refreshRef.current = true;
  };

  // globe
  // The frame loop and gestures, set up once per scene, call the page's latest actions through this.
  /** The diorama has taken the lead from the map: a search pick made on the map runs now. */
  const landed = () => {
    setLead("scene");
    const pick = pendingRef.current;
    pendingRef.current = null;
    pick?.();
  };
  // journey
  /** The followed flight has climbed out of the diorama: the map takes the camera, aimed at it, from here. */
  const journeyOut = (now: number) => {
    const scene = sceneRef.current;
    // Asked for again each frame until the map is there.
    if (!globeRef.current) mapStart.makeDue();
    if (!scene || !globeRef.current) return;
    leaveCamera();
    traffic?.replay.goLive();
    goalRef.current = null;
    followRef.current = null; // not the reader's: the camera passes to the map, and the journey goes with it
    world.journeyToMap(scene.currentView, airport, now);
    refreshRef.current = true;
  };
  // /journey
  const actionsRef = useRef({ mapLeading, outToMap, zoomOut, onAirport, landed, journeyOut, journeyLanded: world.journeyLanded, stopJourney: world.stopJourney, clearFollow, showMap: world.showMap, setLead, chooseCamera, sheet });
  useEffect(() => {
    actionsRef.current = { mapLeading, outToMap, zoomOut, onAirport, landed, journeyOut, journeyLanded: world.journeyLanded, stopJourney: world.stopJourney, clearFollow, showMap: world.showMap, setLead, chooseCamera, sheet };
  });
  // /globe

  // search
  const search = useSearch({
    map: traffic?.map ?? null,
    entriesRef,
    sceneRef,
    labelsRef,
    goalRef,
    viewRef,
    followRef,
    refreshRef,
    onFlight: (id, on, named) => {
      // The card of the flight the page's own link names leaves the Sheet as it is.
      selectFlight(id, !named || focusPicker);
      if (!on) return;
      // Following is the orbit's: out of a mode first, as the card's Follow does from the orbit.
      leaveCamera();
      followRef.current = { id, distance: Math.min(sceneRef.current?.currentView.distance ?? Infinity, FOLLOW_DISTANCE), angle: null };
      goalRef.current = null;
      setChrome((prev) => ({ ...prev, following: true }));
    },
    // Named by the link the page opened on, not by a search's pick at another airport.
    onNamed: (id) => {
      if (!focusPicker) linkedRef.current = id;
    },
    leaveCamera,
    onAirport: pickAirport,
  });
  // On the map, a flight or place here lands on the diorama first; its own frames would undo the pick before then.
  const onSearchFlight = (id: string, follow: boolean) => afterLanding(() => search.onFlight(id, follow));
  const searchProps: SearchProps = {
    ...search,
    onFlight: onSearchFlight,
    onPlace: (place: Parameters<typeof search.onPlace>[0]) =>
      afterLanding(() => {
        clearFollow({ kind: "slide" }); // journey: the camera goes to the place, away from the flight
        search.onPlace(place);
      }),
    // A flight elsewhere: the airport it is near opens on it; one near this airport is followed in its diorama while the diorama draws it; anywhere else the world map follows it.
    onRemote: (flight, summary) => {
      if (summary.opens === "airport" && summary.selectBy) pickAirport(summary.nearest, summary.selectBy);
      else if (summary.opens === "here" && flight.hex && entriesRef.current.some((e) => e.aircraft.id === flight.hex)) onSearchFlight(flight.hex, true);
      else {
        sheet.picked();
        followOnMap(flight, summary);
      }
    },
    mapFollows,
  };
  const { open: openOver } = sheet;
  useSearchKey(useCallback(() => openOver("search"), [openOver]));
  // /search

  // replay
  // The time bar: LIVE, a speed, or a moment since the page opened, on performance.now() as the frame loop is.
  const replayLive = () => {
    traffic?.replay.goLive();
    refreshRef.current = true;
  };
  const replayRate = (rate: ReplayRate) => {
    if (traffic) traffic.replay.play(rate, traffic.clock(), performance.now() / 1000);
    refreshRef.current = true;
  };
  const replaySeek = (position: number) => {
    if (!traffic) return;
    const { start } = traffic.replay.status(traffic.clock());
    traffic.replay.seek(start + position, traffic.clock(), performance.now() / 1000);
    refreshRef.current = true;
  };
  // /replay

  // Traffic: the fixture (a frozen, reproducible moment) or the live feed.
  useEffect(() => {
    if (!hasWebGL2) return;
    let stopped = false;
    let stopPoll = () => {};
    let heardTimer: number | undefined;
    (async () => {
      const [{ TrafficView, fixtureTime }, { Tracker }, { parseTraffic }, { loadAirportMap }, { Replay }, { GroundPaths }, { recordedTraffic }] = await Promise.all([
        import("@/lib/traffic-view"),
        import("@/lib/tracker"),
        import("@/lib/traffic"),
        import("@/lib/airport-data"),
        import("@/lib/replay"),
        import("@/lib/taxi-route"),
        import("@/lib/recorded-traffic"),
      ]);
      const map = await loadAirportMap(airport.code);
      if (stopped) return;
      const params = new URLSearchParams(window.location.search);
      const fixture = params.get("fixture");
      // A frozen recording (`?fixture=1`, `?fixture=sequence`) is a moment of its own, on a clock that stands
      // still: it keeps a tracker of its own. Everything else is on the feed's clock, in the page's one tracker,
      // which this airport's feed fills and its diorama reads (only the aircraft its feed lists, in its metres).
      const frozenRecording = fixture === "1" || fixture === "sequence";
      const shared = frozenRecording ? null : await sky();
      if (stopped) return;
      const tracker: TrafficFeed = shared ? shared.airport(airport.code, airport) : new Tracker();
      const view = new TrafficView(map, airport);
      // replay
      // Taxi trails follow the taxiways, so the time-lapse never draws an aircraft across the grass.
      const replay = new Replay(tracker, { elevationFt: airport.elevationFt, ground: new GroundPaths(map) });
      const replayView = new TrafficView(map, airport);
      const addRoutes = (routes: Parameters<TrafficView["addRoutes"]>[0]) => {
        view.addRoutes(routes);
        replayView.addRoutes(routes);
        // The routes flown from the built airports are the world map's network at country scale.
        addMapRoutes(routes);
      };
      // /replay
      let clock: () => number;
      let sequence: TrafficSnapshot[] | null = null;
      let notice: string | null = null;
      if (fixture) startFeed(Date.now(), fixtureFeed(params.get("feed")));
      else startFeed(Date.now());
      // The recorded sequence is of Atlanta: elsewhere it only supplies the frozen moment, and there is no traffic.
      const atlanta = airportByCode("atl")!;
      const elsewhere = airport.code !== atlanta.code;
      if (fixture === "1") {
        // The airport's recording, frozen (Atlanta's, and Dallas-Fort Worth's cut from the region recorded
        // round it); an airport with none stands empty at the moment Atlanta's was made.
        const recorded = await recordedTraffic(airport);
        if (recorded) {
          tracker.add(recorded.snapshot);
          addRoutes(recorded.routes);
        } else notice = NO_FIXTURE_TRAFFIC;
        const frozenAt = fixtureTime(recorded?.snapshot ?? parseTraffic((await import("@/lib/__fixtures__/adsblol_atl.json")).default, atlanta));
        clock = () => frozenAt;
        // replay
      } else if (fixture === "sequence") {
        // A recorded stretch of live traffic, loaded as if the page had been open all through it; the clock stops at its end.
        const { readSequence, SEQUENCE_URL } = await import("@/lib/sequence");
        const res = await fetch(SEQUENCE_URL);
        if (!res.ok) throw new Error(`sequence: ${res.status}`);
        const snapshots = await readSequence(await res.arrayBuffer(), atlanta);
        if (elsewhere) notice = NO_FIXTURE_TRAFFIC;
        else {
          sequence = snapshots;
          for (const snapshot of snapshots) {
            tracker.add(snapshot);
            replay.add(snapshot);
          }
          addRoutes((await import("@/lib/__fixtures__/routes_atl.json")).default);
        }
        const frozenAt = fixtureTime(snapshots.at(-1)!);
        clock = () => frozenAt;
        // /replay
      } else {
        // The live feed, or `?fixture=journey`'s recording standing in for the network: the same code reads both.
        const feed = await source();
        if (stopped || !shared) return;
        // Run on the feed's own clock, the page's one, read once a frame: the diorama draws the shared tracker at
        // the very moment the map and the journey draw it, so its playback delay is measured against the same timestamps.
        clock = shared.time;
        const load = async () => {
          try {
            const res = await feed.get(`/api/traffic/${airport.code}`);
            if (!res.ok) {
              if (!stopped) recordFeedFailure(res.status);
              return;
            }
            const snapshot = await res.json();
            if (stopped || typeof snapshot?.time !== "number") return;
            feed.heard(snapshot.time);
            // feed-health
            // A stale answer is the server's last good snapshot: the tracker drops one that is not newer than
            // what it holds, and the LIVE dot says how old the data is.
            recordFeedAnswer(snapshot, Date.now());
            // /feed-health
            tracker.add(snapshot);
            // The picture plays PLAYBACK_DELAY behind the feed: until it reaches the first answer the tracker has
            // nothing to draw, and the counts would read a false "0 tracked" rather than that traffic is on its way.
            // Half a second past it, as an aircraft fades in from nothing at its first sample.
            heardTimer ??= window.setTimeout(() => {
              if (!stopped) setHeard(true);
            }, Math.max(0, snapshot.time + PLAYBACK_DELAY + 0.5 - clock()) * 1000);
            replay.add(snapshot); // replay
            addRoutes(snapshot.routes);
            // alerts: from the poll, not the drawn frame, so a tab the browser has stopped drawing still alerts
            const watched = new Set<string>();
            if (followRef.current) watched.add(followRef.current.id);
            if (journeyRef.current) watched.add(journeyRef.current.hex);
            feedAlerts(snapshot.time, snapshot.aircraft, watched);
            // On the map, military aircraft that fly into the view, wherever it is.
            const globe = globeRef.current;
            if (globe && leadRef.current.by === "map") {
              const military = globe.militaryInView;
              viewAlerts(snapshot.time, military.list, military.view);
            }
            // /alerts
          } catch {
            // A missed poll is covered by the tracker's dead reckoning; the next one catches up, and until
            // then the LIVE dot counts the data's age.
            if (!stopped) recordFeedFailure(null);
          }
        };
        void load();
        stopPoll = feed.every(POLL_MS / 1000, load);
      }
      // The fixtures hold their traffic from the start; the live feed (and the journey's recording) is heard from its first answer, above.
      if (frozenRecording) setHeard(true);
      if (!stopped) setTraffic({ map, tracker, view, clock, replay, replayView, sequence, notice });
    })().catch((error: unknown) => {
      console.error("atc: traffic failed to start", error);
      if (!stopped) setStatus("failed");
    });
    return () => {
      stopped = true;
      stopPoll();
      window.clearTimeout(heardTimer);
    };
  }, [hasWebGL2, airport, globeRef, leadRef, source, sky, journeyRef, feedAlerts, viewAlerts, addMapRoutes]);

  // The FAA's delay programs, airport-wide. The fixture has none, so its cards say so.
  useEffect(() => {
    let stopped = false;
    if (new URLSearchParams(window.location.search).has("fixture")) {
      queueMicrotask(() => {
        if (!stopped) setNas({ updated: null, airports: {} });
      });
      return () => {
        stopped = true;
      };
    }
    // One failed read keeps the last answer (it is at most a poll old); a second says it is unavailable.
    let failures = 0;
    const load = async () => {
      let body: NasStatus | null = null;
      try {
        const res = await fetch("/api/status");
        if (res.ok) body = (await res.json()) as NasStatus;
      } catch {
        // Counted below as a failed read.
      }
      if (stopped) return;
      if (body && typeof body.airports === "object" && body.airports !== null) {
        failures = 0;
        setNas(body);
      } else {
        failures++;
        setNas((prev) => (failures < 2 ? (prev ?? null) : null));
      }
    };
    void load();
    const timer = window.setInterval(load, STATUS_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, []);

  // weather
  // The airport's METAR: the recorded one with the fixture, the live one otherwise; `?metar=` puts any
  // report in its place (and `?sun=` any time of day), so a shot can show fog or rain at will.
  useEffect(() => {
    let stopped = false;
    const params = new URLSearchParams(window.location.search);
    weatherRef.current.sunAt = params.get("sun");
    const take = (m: Metar | null) => {
      if (stopped) return;
      weatherRef.current.metar = m;
      setMetar(m);
    };
    let timer = 0;
    (async () => {
      const lib = await import("@/lib/metar");
      const raw = params.get("metar");
      if (raw) return take(lib.parseMetar(raw));
      if (params.get("fixture") === "1") return take(airport.code === "atl" ? lib.parseMetarResponse((await import("@/lib/__fixtures__/metar_atl.json")).default, airport.icao) : null);
      // The journey is a recording: no live weather with it, only what ?metar= asks for.
      if (params.get("fixture") === "journey") return take(null);
      // As the FAA status poll: one failed read keeps the last report; a second drops it.
      let failures = 0;
      const load = async () => {
        let body: Metar | null = null;
        try {
          const res = await fetch(`/api/weather/${airport.code}`);
          if (res.ok) body = (await res.json()) as Metar;
        } catch {
          // Counted below as a failed read.
        }
        if (body && typeof body.raw === "string") {
          failures = 0;
          take(body);
        } else if (++failures >= 2) {
          take(null);
        }
      };
      await load();
      if (!stopped) timer = window.setInterval(load, WEATHER_MS);
    })().catch((error: unknown) => console.error("atc: weather failed to load", error));
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [airport]);
  // /weather

  // The model, in the chosen theme, and the frame loop that draws the traffic on it.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !traffic) return;
    let stopped = false;
    let teardown = () => {};

    (async () => {
      const [{ AirportScene, DEFAULT_VIEW }, { placeTag, sceneLabels }] = await Promise.all([import("@/lib/scene/airport-scene"), import("@/lib/scene/labels")]);
      if (stopped) return;
      const { map, view, clock, replay, replayView } = traffic;
      const sceneTheme = THEMES[theme];
      const airportClock = clockFormat(airport.timeZone);
      const scene = new AirportScene(host, map, sceneTheme, graphics().settings);
      const unsubscribe = graphics().subscribe(() => scene.setTier(graphics().settings));
      const cap = new FrameCap();
      sceneRef.current = scene;

      // Labels pinned to the model, as DOM so they stay crisp and in the page's typeface. A halo in the
      // page colour keeps them readable over the aircraft drawn under them.
      const labels: { label: SceneLabel; el: HTMLDivElement; width: number; height: number }[] = [];
      const labelLayer = labelsRef.current!;
      for (const label of sceneLabels(map, MODEL.heightScale)) {
        const el = document.createElement("div");
        el.textContent = label.text;
        el.className =
          label.kind === "concourse"
            ? "scene-label absolute left-0 top-0 text-[12.5px] font-semibold tracking-[0.08em] text-label will-change-transform"
            : "scene-label absolute left-0 top-0 text-[10.5px] font-semibold tracking-[0.06em] text-label-faint will-change-transform";
        labelLayer.appendChild(el);
        labels.push({ label, el, width: 0, height: 0 });
      }
      // Their sizes, for keeping the selected flight's tag off them; measured again once the fonts are in.
      const measure = () => {
        for (const item of labels) {
          item.width = item.el.offsetWidth;
          item.height = item.el.offsetHeight;
        }
      };
      measure();
      void document.fonts.ready.then(() => {
        if (!stopped) measure();
      });
      let tagSize = { width: 0, height: 0 };
      let tagSide = 0;
      /** Where the page's controls sit, measured with the chrome four times a second. */
      let controls: Rect[] = [];
      let bounds: Rect = { left: 0, top: 0, right: 0, bottom: 0 };

      /** The strip of map the Sheet leaves, as it last settled, on a phone held upright; where it is docked the field is framed beside it with room to spare. */
      const strip = () => freeStrip(sheetFrame.current, { width: host.clientWidth, height: host.clientHeight });
      let free: Area;

      const resize = () => {
        const width = host.clientWidth;
        const height = host.clientHeight;
        free = strip();
        const docked = sheetFrame.current.docked;
        scene.resize(width, height, window.devicePixelRatio, !docked ? free : { left: FIELD_MARGIN.x, top: FIELD_MARGIN.top, right: free.right - FIELD_MARGIN.x, bottom: height - FIELD_MARGIN.bottom }, !docked);
        bounds = { left: 8, top: 8, right: free.right - 8, bottom: height - 8 };
      };
      resize();
      scene.setView(viewRef.current);
      const observer = new ResizeObserver(resize);
      observer.observe(host);

      let entries: TrafficEntry[] = entriesRef.current;
      // filters: how far each aircraft is faded out for them, and the predicted paths left once those are taken away.
      const ghosts = new Ghosts();
      const seen = seenRef.current;
      let lastGhost = 0;
      let pathsFrom: ScenePath[] | null = null;
      let pathsHidden = "";
      let pathsKept: ScenePath[] = NO_PATHS;
      const page = host.closest("main");
      let lastBackdrop = "";
      let lastSample = 0;
      let sampled: string | null = null;
      let lastChrome = 0;
      // path-pulse: what the map was last given of the selected flight's approach or climb-out, and which map.
      let mapPath: { path: unknown; globe: unknown } = { path: undefined, globe: undefined };
      let lastFrame = 0;
      let frameId = 0;
      /** Moves the camera and remembers where; null is the framed view. */
      const moveTo = (v: OrbitView | null) => {
        viewRef.current = v;
        scene.setView(v);
      };

      // globe
      /**
       * One camera between the map and the diorama. While the map leads, the diorama takes the map's view
       * and is drawn over it as the camera closes on the airport (the ground plan first, then the
       * buildings rising), until it covers the map and takes the lead, settling on the framed view. While
       * the diorama leads, the map is kept in step under it, ready for the zoom back out. Returns whether
       * the diorama is in view at all, so a frame with nothing of it showing is not drawn.
       */
      let lastFollow = 0;
      /** How much of the diorama covers the map this frame (1 while it leads), for the chrome's backdrop. */
      let shownNow = 1;
      /** How far out the haze is pushed this frame (a journey framing a field), 1 otherwise. */
      let hazeReach = 1;
      const handOver = (now: number): boolean => {
        const globe = globeRef.current;
        const stage = stageRef.current!;
        const mapLayer = mapRef.current!;
        if (!globe) return true;
        // A frame with no size (a hidden tab) has no camera to share with the map: nothing hands over until it has.
        if (!(host.clientHeight > 0)) return false;
        globe.setLens({ height: host.clientHeight, fovDeg: DEFAULT_VIEW.fovDeg });
        // The map centres where the diorama draws the point it looks at (off-centre, clear of the column).
        const at = scene.currentView;
        globe.setAnchor(scene.project(at.target[0], at.target[1], at.height));
        const band = bandOf(scene);
        const lead = leadRef.current;
        // journey
        const j = journeyRef.current;
        const journeying = j?.stage === "map";
        if (journeying) {
          // A 3D camera gives way to the Handover at the end of the journey this Diorama is, once the journey's
          // own shot is where the Diorama covers the map (enRouteShare, handoverBand); between the two ends, or
          // at a destination whose feed does not have the flight yet (its Diorama never covers the map), it holds.
          const v = globe.journeyView;
          const takes = airport.code !== j.destination?.code || entries.some((e) => e.aircraft.id === j.hex);
          const atEnd = airport.code === j.origin.code || airport.code === j.destination?.code;
          globe.setEnRouteShare(enRouteShare(v.distance, handoverBand(band, { atEnd, overField: overAirport(v, scene.homeView, band), takes })));
          globe.drive(now, true);
        }
        // /journey
        if (lead.by === "map") {
          if (lead.land) {
            // Picked from the picker or the search: this diorama has loaded, so the map comes down onto it.
            lead.land = false;
            globe.flyTo({ ...scene.homeView, distance: scene.bounds.maxDistance * 0.98 });
          }
          // In an En-route 3D camera, the journey's own Map shot: the Handover judges the flight's ends as on the flat map.
          const v = journeying ? globe.journeyView : globe.view;
          // Coming down on another built airport: switch to it, so its diorama is ready by the time the
          // camera reaches it. This one is not drawn again.
          const centre = journeying ? globe.journeyCamera : globe.camera;
          // No Handover while Overhead is open: the reader is looking at their own area (one-sheet grill, 21).
          const holding = overheadRef.current && !journeying;
          const below = holding ? null : landingAirport({ lat: centre.lat, lng: centre.lng }, v.distance, AIRPORTS);
          // Not the airport just left while a pick flies on, and a followed flight's map only on its destination.
          if (below && switchesToLanding(below, { here: airport.code, flyingTo: globe.flyingTo, journey: journeying ? { destination: j.destination?.code ?? null } : null })) {
            actionsRef.current.onAirport(below.code, undefined, "landing");
            stage.style.opacity = "0";
            shownNow = 0;
            return false;
          }
          // Zoomed in somewhere other than this airport, the diorama stays hidden: it would otherwise take the lead far from its field.
          let shown = !holding && (journeying || overAirport(v, scene.homeView, band)) ? reveal(v.distance, band) : 0;
          if (shown < 0.98) lead.armed = true;
          globe.setGuide(holding ? null : { home: scene.homeView, band });
          // journey
          if (journeying) {
            // The 3D view keeps the diorama out of the way as far as it has the camera: it has eased into the
            // journey's own shot, the flat camera the diorama is drawn on, by the time the band begins.
            shown *= 1 - globe.enRouteBlend;
            const entry = entries.find((e) => e.aircraft.id === j.hex);
            if (entry) {
              const shot = j.shot(journeyFix(entry, airport));
              const field = shot.field === "origin" ? j.origin : (j.destination ?? j.origin);
              if (shot.aim > 0) hazeReach = fogReach(v, toLocal(airport, field.latitude, field.longitude));
            }
            // Until the destination's feed has the flight, the diorama stays half over the map, so the
            // aircraft stays drawn on the map meanwhile.
            if (!entry && airport.code === j.destination?.code) shown = Math.min(shown, 0.5);
            if (shown >= 1 && lead.armed && airport.code === j.destination?.code && entry) {
              // The destination's diorama covers the map with the flight in its feed: it follows the flight
              // from the camera the map had, aimed back up at the aircraft, so nothing moves.
              globe.setGuide(null);
              const shot = j.shot(journeyFix(entry, airport));
              const aimed = liftView(v, entry.scene.heightM * (1 - shot.aim));
              moveTo(aimed);
              goalRef.current = null;
              followRef.current = { id: j.hex, distance: aimed.distance, angle: { azimuthDeg: aimed.azimuthDeg, elevationDeg: aimed.elevationDeg } };
              pickedRef.current = j.hex;
              // Ridden in a 3D camera, the flight is taken up in the destination's Approach camera when it has one for it, else in Orbit.
              const ridden3D = globe.enRouteCamera !== "map";
              actionsRef.current.journeyLanded();
              if (ridden3D) actionsRef.current.chooseCamera(arrivalCamera(cameraModes(map, { runway: entry.situation.runway, state: entry.situation.state })));
              actionsRef.current.setLead("scene");
              refreshRef.current = true;
              stage.style.opacity = "1";
              stage.style.maskImage = "";
              scene.setRise(1);
              globe.setReveal(1);
              shownNow = 1;
              return true;
            }
          }
          // /journey
          shownNow = shown;
          // The chrome turns to the map's once the map is most of what shows, and back as the diorama rises.
          if (journeying) actionsRef.current.showMap(shown < 0.5);
          if (shown >= 1 && lead.armed && !journeying) {
            // The diorama covers the map: it takes the lead and settles on the framed view (or on what was
            // picked in the search on the way down).
            globe.setGuide(null);
            followRef.current = null; // not the reader's: the diorama has taken the lead
            moveTo(v);
            goalRef.current = { to: "home", from: null, start: 0 };
            refreshRef.current = true;
            actionsRef.current.landed();
          } else {
            goalRef.current = null;
            followRef.current = null; // not the reader's: the map is leading the camera
            viewRef.current = v;
            scene.setView(v);
          }
          stage.style.opacity = String(shown);
          // The diorama comes up in an ellipse round the field, the map still in view around it.
          const field = scene.homeView.target;
          const pxPerM = host.clientHeight / (2 * v.distance * Math.tan((DEFAULT_VIEW.fovDeg * Math.PI) / 360));
          // A followed flight is not inside the airport's ellipse: its hands are a plain cross-fade, the
          // aircraft drawn on the map where the diorama draws it.
          stage.style.maskImage = shown < 1 && !journeying ? revealMask(scene.project(field[0], field[1], 0), scene.bounds.radius * pxPerM, Math.sin((v.elevationDeg * Math.PI) / 180), shown) : "";
          const rise = Math.max(0, (shown - RISE_FROM) / (1 - RISE_FROM));
          scene.setRise(rise);
          globe.setReveal(shown, rise);
          mapLayer.style.visibility = "visible";
          // While the two show at once on a journey, the map draws this frame's camera now, not on its
          // own next frame, so the map and the diorama never show the flight at two moments.
          if (journeying && shown > 0 && shown < 1) globe.map.redraw();
          return shown > 0;
        }
        shownNow = 1;
        stage.style.opacity = "";
        stage.style.maskImage = "";
        scene.setRise(1);
        globe.setReveal(1);
        if (now - lastFollow > MAP_FOLLOW_MS) {
          lastFollow = now;
          // Aimed at the ground along the diorama's line of sight, the only thing the map can look at.
          globe.follow(groundView(scene.currentView));
          mapLayer.style.visibility = "visible";
        }
        mapStart.settle();
        return true;
      };
      // /globe
      const tick = (now: number) => {
        frameId = requestAnimationFrame(tick);
        // React clears the refs when this airport's page goes (a landing on another airport) and runs this
        // effect's cleanup a little later: a frame in between has nothing to draw into.
        if (!stageRef.current || !tagRef.current || !leaderRef.current || !beaconRef.current) return;
        // While the map leads, its frames carry the journey and the Handover: none is left out.
        if (leadRef.current.by === "scene" && !cap.due(now, graphics().settings.fps)) return;
        hazeReach = 1;
        const time = clock();
        // replay
        // Live, or the moment the replay is at: the history answers for any time since the page opened.
        const { picture, aircraft } = replay.frame(time, now / 1000);
        const frame = replay.views(view, replayView).frame(aircraft);
        // /replay
        entries = frame.entries;
        // journey: on a phone the shot keeps the aircraft clear of the card at the foot.
        if (journeyRef.current) journeyRef.current.compact = !sheetFrame.current.docked;
        // journey: the flight as this diorama draws it is the journey's sighting while it is in this feed.
        const sighted = journeyRef.current && entries.find((e) => e.aircraft.id === journeyRef.current!.hex);
        journeyRef.current?.sight(sighted ? journeyFix(sighted, airport) : null, now);
        // The search reads what is drawn from here rather than working the frame out again.
        entriesRef.current = entries;
        // filters
        // An aircraft the filters leave out fades rather than goes; the one picked or followed stays, whatever they say.
        const filters = filtersRef.current;
        const filtering = filtersActive(filters);
        const ghostStep = Math.min(1, (now - lastGhost) / GHOST_MS);
        lastGhost = now;
        const kept: TrafficEntry[] = [];
        const hidden: string[] = [];
        for (const e of entries) {
          const id = e.aircraft.id;
          const out = filtering && id !== pickedRef.current && id !== followRef.current?.id && id !== journeyRef.current?.hex && !matches(filters, subjectOfEntry(e));
          const ghost = ghosts.track(id, out, ghostStep);
          if (ghost > 0) e.scene.ghost = ghost;
          if (ghost >= GHOSTED) hidden.push(id);
          if (!out) kept.push(e);
        }
        ghosts.sweep();
        const counts = filtering ? countTraffic(kept.map((e) => ({ onGround: e.aircraft.onGround, situation: e.situation }))) : frame.counts;
        const featured = filtering ? (pickFeatured(kept.map((e) => ({ x: e.aircraft.x, y: e.aircraft.y, situation: e.situation, entry: e })))?.entry ?? null) : frame.featured;
        // /filters
        // Easing goes by elapsed time, so a slow frame does not slow the camera.
        const k = 1 - (1 - EASE) ** Math.min(4, lastFrame ? (now - lastFrame) / (1000 / 60) : 1);
        lastFrame = now;
        let followed = followRef.current;
        const rig = rigRef.current;
        // journey: only the reader's own acts end a journey (clearFollow, where the reader clears the follow). A follow found cleared with the
        // journey running was cleared by something else (a scene rebuilt for a theme, a Viewer remounted by a hand, a frame with no fix): it goes
        // back on the journey's flight once the flight is drawn here.
        const journeying = journeyRef.current;
        if (journeying) {
          // Where the flight is, as this diorama draws it, else as the journey last had it (its own reads, then where it stood on the ground).
          const drawnEntry = entries.find((e) => e.aircraft.id === journeying.hex);
          const at = drawnEntry ? journeyFix(drawnEntry, airport) : journeying.fix();
          const frame = journeyFrame({ journey: { hex: journeying.hex, stage: journeying.stage, lostMs: journeying.lostFor() }, followedId: followed?.id ?? null, drawn: !!drawnEntry, onGround: !!at?.onGround, cameraActive: rig.active, mapLeads: leadRef.current.by === "map" });
          if (frame.restore) {
            followed = followRef.current = { id: journeying.hex, distance: Math.min(scene.currentView.distance, FOLLOW_DISTANCE), angle: null };
            refreshRef.current = true;
          }
          // A flight lost from every feed: held where it was last seen, camera and card, for the hold; then, on the ground, waited for at its
          // origin and arrived at its destination, and in the air let go. Judged whether or not the camera follows it (journeyFrame).
          if (frame.lost === "arrive") journeying.arrive(null, true);
          else if (frame.lost === "release") {
            followRef.current = null; // not the reader's: the journey ends because the flight is gone, which stopJourney says
            refreshRef.current = true;
            actionsRef.current.stopJourney();
          } else if (journeying.stage === "destination" && at) {
            // Read standing at a gate or stand, the journey ends there; or the flight went quiet by one (its transponder switched off on the stand).
            if (drawnEntry && drawnEntry.aircraft.onGround && (drawnEntry.aircraft.groundSpeedKt ?? 0) < 1 && drawnEntry.situation.state === "parked") journeying.arrive(drawnEntry.situation.place ?? null, false);
            else {
              const [x, y] = toLocal(airport, at.latitude, at.longitude);
              const recent = journeying.recentGround().map((f) => {
                const [fx, fy] = toLocal(airport, f.latitude, f.longitude);
                return { x: fx, y: fy };
              });
              const quiet = quietArrival({ onGround: at.onGround, groundSpeedKt: at.groundSpeedKt, x, y, headingDeg: at.headingDeg }, journeying.silentFor(), map, recent);
              if (quiet) journeying.arrive(quiet.place, true);
            }
          }
        }
        // journey: a journey's flight is the card's from the journey's first frame, in whichever diorama shows it (see selectedOf).
        const owner = journeyRef.current;
        if (owner) pickedRef.current = owner.hex;
        // Picked by the link no longer, once another has been.
        if (pickedRef.current !== linkedRef.current) linkedRef.current = null;
        const drawnNow = (owner && entries.find((e) => e.aircraft.id === owner.hex)) ?? null;
        heldRef.current = heldDrawn(heldRef.current, { airport: airport.code, journey: owner, drawn: drawnNow });
        const found = selectedOf({ entries, picked: pickedRef.current, featured, journey: owner, held: heldRef.current?.entry ?? null });
        // A flight that went quiet by its stand is shown parked there, whatever its last listing said.
        const arrived = owner?.arrived();
        const selected = found && arrived?.quiet && found.aircraft.id === owner!.hex ? { ...found, card: arrivedCard(found.card, arrived) } : found;
        // /journey
        if (rig.active) {
          // cameras
          // A mode's view of the selected flight, eased into and out of; the orbit's view waits in viewRef.
          const picked = selected;
          const aspect = host.clientWidth / Math.max(1, host.clientHeight);
          // Looked around as the reader has, within the mode's limits, which the rig keeps from here.
          // An arrival not yet lined up has the runway its predicted path makes for, so the cameras can keep it in frame.
          const pickedRunway = picked && (picked.situation.runway ?? (picked.situation.state === "arriving" ? (opsRef.current?.pathOf(picked.aircraft.id)?.runway ?? null) : null));
          const shot = modeShot(rig.mode, map, picked && { scene: picked.scene, runway: pickedRunway, state: picked.situation.state }, scene.homeView.target, aspect, rig.look, scene.bounds);
          if (shot) rig.look = shot.look;
          const goal = shot?.view ?? null;
          if (rig.mode !== "orbit" && !goal) {
            // Nothing left to look at (the flight left the feed, or stopped arriving): back to the orbit.
            rig.set("orbit");
            refreshRef.current = true;
          }
          const v = rig.frame(now, scene.currentView, goal ?? viewRef.current ?? scene.homeView, picked?.aircraft.id ?? null);
          scene.setView(v ?? viewRef.current);
          // The map's labels sit at the drawn buildings' heights, which come down to true height close up.
          labelLayer.style.opacity = String(1 - (scene.currentView.eyeLevel ?? 0));
          // /cameras
        } else if (followed) {
          const target = entries.find((e) => e.aircraft.id === followed.id);
          // journey
          // A journey's flight is followed through a gap in this airport's feed (adsb.lol answers 429 and
          // times out under load) on the journey's own reads of it: only with neither for a while is it let go.
          const j = journeyRef.current?.hex === followed.id && journeyRef.current.stage !== "map" ? journeyRef.current : null;
          const fix = target ? journeyFix(target, airport) : (j?.fix() ?? null);
          // /journey
          if (!fix && !j) {
            // Gone from the feed (out of range, or landed and switched off): let go of it. A journey's own flight is never here (j holds it through the gap).
            followRef.current = null;
            refreshRef.current = true;
          } else if (fix && followRef.current === followed) {
            const from = scene.currentView;
            const [px, py] = target ? [target.scene.x, target.scene.y] : toLocal(airport, fix.latitude, fix.longitude);
            let to: Point = [px, py];
            let height = target ? target.scene.heightM : j!.heightOf(fix);
            // journey
            if (j) {
              // The journey's shot of the flight: how far back, which way, and aimed part of the way toward
              // the airport it is leaving or coming to, so both are in the frame.
              const shot = j.shot(fix);
              if (j.setsDistance(fix)) followed.distance = shot.distance;
              const look = j.look(shot, now, from);
              if (look) followed.angle = look;
              const field = shot.field === "origin" ? j.origin : (j.destination ?? j.origin);
              const [fx, fy] = toLocal(airport, field.latitude, field.longitude);
              to = [to[0] + (fx - to[0]) * shot.aim, to[1] + (fy - to[1]) * shot.aim];
              height *= 1 - shot.aim;
              // The camera sits on the shot, plus whatever separated them when it took the flight, dying
              // away at the ease's own pace: an ease toward a moving aircraft trails it, and the map, which
              // carries on from this camera at the hand, would then glide to where the aim should be.
              const s = (followed.settle ??= [from.target[0] - to[0], from.target[1] - to[1], from.height - height]);
              s[0] *= 1 - k;
              s[1] *= 1 - k;
              s[2] *= 1 - k;
              const eased = ease(from, { ...from, ...followed.angle, distance: followed.distance }, k);
              moveTo({ ...eased, target: [to[0] + s[0], to[1] + s[1]], height: height + s[2] });
              // The haze is pushed out past the field the shot frames, so it reads rather than fading into the page.
              if (shot.aim > 0) hazeReach = fogReach(scene.currentView, [fx, fy]);
              // Climbed out past the farthest the diorama goes: the map takes the camera.
              if (j.stage === "origin" && !fix.onGround && scene.currentView.distance >= scene.bounds.maxDistance) actionsRef.current.journeyOut(now);
            } else {
              moveTo(ease(from, { ...from, ...followed.angle, target: to, height, distance: followed.distance }, k));
            }
            // /journey
          }
        } else if (goalRef.current) {
          const move = goalRef.current;
          if (!move.from) {
            move.from = scene.currentView;
            move.start = now;
          }
          const to = move.to === "home" ? scene.homeView : move.to;
          const t = Math.min(1, (now - move.start) / MOVE_MS);
          if (t >= 1) {
            moveTo(move.to === "home" ? null : to);
            goalRef.current = null;
            refreshRef.current = true;
          } else {
            moveTo(ease(move.from, to, 1 - (1 - t) ** 3));
          }
        }
        const drawn = handOver(now); // globe
        scene.setFogReach(hazeReach);
        applyWeather(weatherRef.current, scene, sceneTheme, picture, airport); // weather, lit for the moment drawn
        scene.setAircraft(
          entries.map((e) => e.scene),
          time,
        );
        // replay
        // At 30x and up, each aircraft's last few minutes as a fading light trail.
        scene.setLightTrails(replay.trails(picture, frame.entries.map((e) => e.scene)));
        // /replay
        if (drawn) scene.render();
        // The header's fade and the labels' halo take the colour the frame draws under them (the ground lit
        // by the hour and the weather, the fog, the sky), mixed with the map's page colour as far as the
        // map still shows. Read back a few times a second, straight after the frame is drawn, without waiting on the GPU.
        if (drawn && now - lastSample > CHROME_MS) {
          lastSample = now;
          sampled = scene.topColour(SCRIM_ROW_PX) ?? sampled;
        }
        const backdrop = backdropOver(sceneTheme.background, sampled ?? sceneTheme.background, shownNow);
        if (backdrop !== lastBackdrop) {
          lastBackdrop = backdrop;
          page?.style.setProperty("--scene-clear", backdrop);
        }

        const obstacles: Rect[] = [];
        for (const { label, el, width, height } of labels) {
          const p = scene.project(label.x, label.y, label.h);
          el.style.visibility = p.visible ? "visible" : "hidden";
          el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`;
          if (p.visible) obstacles.push({ left: p.x - width / 2, top: p.y - height, right: p.x + width / 2, bottom: p.y });
        }
        obstacles.push(...controls);

        // path-pulse
        const pulse = opsRef.current;
        // The pulse and board keep to the live picture; a replay shows the traffic as it was, without
        // the paths predicted for it now.
        if (pulse) {
          // The wind settles which way the airport lands when no arrival has shown it yet.
          pulse.setWind(weatherRef.current.metar?.wind ?? null);
          const paths = replay.isLive ? pulse.update(entries, time - PLAYBACK_DELAY, selected?.aircraft.id ?? null) : NO_PATHS;
          // filters: no path is drawn for an aircraft faded out; the filtered list is made again only when the paths or the faded set change.
          const hiddenKey = hidden.join(",");
          if (hiddenKey && paths !== NO_PATHS) {
            if (paths !== pathsFrom || hiddenKey !== pathsHidden) {
              pathsFrom = paths;
              pathsHidden = hiddenKey;
              pathsKept = paths.filter((p) => !hidden.includes(p.id));
            }
          }
          scene.setPaths(hiddenKey && paths !== NO_PATHS ? pathsKept : paths, selected?.aircraft.id ?? null);
          // The map draws the same approach or climb-out at region zoom; sent again only when it changes.
          const path = selected && replay.isLive ? pulse.pathOf(selected.aircraft.id) : null;
          const globe = globeRef.current;
          if (globe && (path !== mapPath.path || globe !== mapPath.globe)) {
            mapPath = { path, globe };
            globe.setProcedure(path, airport, selected?.aircraft.id ?? null);
          }
        }
        // /path-pulse
        const tag = tagRef.current!;
        const leader = leaderRef.current!;
        if (selected) {
          const p = scene.project(selected.scene.x, selected.scene.y, selected.scene.heightM);
          // Clear of the concourse letters and runway designators, so the tag never hides them.
          const placed = placeTag(p, tagSize, obstacles, bounds, tagSide);
          tagSide = placed.side;
          tag.style.visibility = leader.style.visibility = p.visible ? "visible" : "hidden";
          tag.style.transform = `translate(${placed.box.left}px, ${placed.box.top}px)`;
          leader.setAttribute("x1", String(p.x));
          leader.setAttribute("y1", String(p.y));
          leader.setAttribute("x2", String(placed.leader.x));
          leader.setAttribute("y2", String(placed.leader.y));
        } else {
          tag.style.visibility = leader.style.visibility = "hidden";
        }
        // journey: the followed flight's beacon, the map's own mark drawn over the diorama wherever the
        // model is too small to read, so the subject reads at every distance and the mark carries
        // straight across a hand (the stage fades it out as the map's fades in, in the same place).
        const beacon = beaconRef.current!;
        const followedHex = journeyRef.current?.hex;
        const subject = followedHex && drawn ? entries.find((e) => e.aircraft.id === followedHex) : undefined;
        if (subject) {
          const s = subject.scene;
          const at = scene.project(s.x, s.y, s.heightM);
          const h = (s.headingDeg * Math.PI) / 180;
          const nose = scene.project(s.x + Math.sin(h) * SUBJECT_LENGTH_M, s.y + Math.cos(h) * SUBJECT_LENGTH_M, s.heightM);
          const lengthPx = Math.hypot(nose.x - at.x, nose.y - at.y);
          const show = at.visible ? Math.max(0, Math.min(1, (BEACON_UNTIL_PX - lengthPx) / BEACON_FADE_PX)) : 0;
          beacon.style.visibility = show > 0 ? "visible" : "hidden";
          if (show > 0) {
            const v = scene.currentView;
            const zoom = orbitToMap(groundView(v), airport, { height: host.clientHeight, fovDeg: v.fovDeg ?? DEFAULT_VIEW.fovDeg }).zoom;
            const iconPx = GLYPH_PX * journeyIconSize(zoom);
            const glyph = beacon.lastElementChild as SVGElement;
            glyph.style.width = glyph.style.height = `${iconPx}px`;
            glyph.style.transform = `translate(-50%, -50%) rotate(${s.headingDeg - v.azimuthDeg}deg)`;
            // Lying on the ground as the map's does: its circle and icon are drawn in the map's plane.
            beacon.style.opacity = String(show);
            beacon.style.transform = `translate(${at.x}px, ${at.y}px) scaleY(${Math.sin((v.elevationDeg * Math.PI) / 180)})`;
          }
        } else {
          beacon.style.visibility = "hidden";
        }

        if (refreshRef.current || now - lastChrome > CHROME_MS) {
          lastChrome = now;
          refreshRef.current = false;
          // filters: what is last seen of each aircraft, for the board and for the lists the filters offer.
          const subjects = entries.map((e) => snapshotSubject(subjectOfEntry(e)));
          rememberSeen(seen, entries.map((e, i) => ({ id: e.aircraft.id, subject: subjects[i] })), SEEN_MAX);
          // The tag's words change with the card's, so the two never disagree.
          tag.children[0].textContent = selected?.card.callsign ?? "";
          tag.children[1].textContent = selected?.card.tag ?? "";
          tagSize = { width: tag.offsetWidth, height: tag.offsetHeight };
          // The page's controls and panels, which the tag keeps clear of as it does the labels.
          const origin = host.getBoundingClientRect();
          const screen = { width: host.clientWidth, height: host.clientHeight };
          const over = covered(sheetFrame.current, screen);
          controls = [...(host.closest("main")?.querySelectorAll("[data-top-chrome] > *, .map-buttons, .show-panel") ?? [])]
            .map((el) => el.getBoundingClientRect())
            .filter((r) => r.width > 0 && r.height > 0)
            .map((r) => ({ left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top }));
          if (over) controls.push(over);
          // The frame follows the strip of map as the Sheet settles: on a phone it keeps what it looks at in the middle of it.
          const left = strip();
          if (Math.abs(left.top - free.top) > 4 || Math.abs(left.bottom - free.bottom) > 4 || Math.abs(left.right - free.right) > 4) {
            if (sheetFrame.current.docked) {
              if (Math.abs(left.right - free.right) > 4) resize();
            } else {
              free = left;
              bounds = { ...bounds, right: left.right - 8 };
              scene.setFreeArea(left);
            }
          }
          if (selected) leader.style.stroke = `var(--color-${selected.card.state})`;
          // weather: the drawn time; replay: the moment the picture is of
          const drawn = drawnTime(weatherRef.current, picture, airport);
          const picked = selected && selected.aircraft.id === pickedRef.current ? pickedRef.current : null;
          const next: ChromeState = {
            counts,
            total: entries.length,
            options: filterOptions(leadRef.current.by === "map" ? (globeRef.current?.subjectsInView ?? []) : subjects, filters),
            card: selected?.card ?? null,
            pick: { id: picked, ...cardOf({ pick: picked, linked: linkedRef.current, followed: followRef.current?.id ?? journeyHexRef.current }) },
            // path-pulse: the published procedure the selected flight's path follows, cited on its card
            procedure: selected && pulse && replay.isLive ? pulse.citationOf(selected.aircraft.id) : null,
            // Every moving aircraft: the list folds to its first rows until it is expanded.
            movements: activeMovements(kept, selected?.aircraft.id ?? null),
            clock: clockFace(drawn, airport.timeZone, "airport"),
            // A journey is followed even while the map has the camera.
            following: followRef.current !== null || (!!selected && journeyRef.current?.hex === selected.aircraft.id),
            moved: viewRef.current !== null || goalRef.current !== null || rig.active,
            camera: rig.mode,
            cameras: cameraModes(map, selected && { runway: selected.situation.runway, state: selected.situation.state }),
            // replay
            replay: replayStatus(replay, time, airportClock),
            // /replay
            inView: leadRef.current.by === "map" ? (globeRef.current?.aircraftInView ?? null) : null,
            airports: leadRef.current.by === "map" && globeRef.current ? airportsInView(AIRPORTS, globeRef.current.airportCounts, globeRef.current.viewBounds()).map(({ airport: a, aircraft }) => ({ code: a.code, name: a.name, city: a.city, aircraft })) : [],
          };
          setChrome((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
          // path-pulse
          if (pulse) {
            const view = pulse.view(time - PLAYBACK_DELAY);
            // filters: the board lists the flights that pass, by what was last seen of each (it keeps those already gone from the feed).
            const shown = filtering ? { ...view, board: view.board.filter((f) => matches(filters, seen.get(f.id) ?? { callsign: f.callsign })) } : view;
            setOps((prev) => (JSON.stringify(prev) === JSON.stringify(shown) ? prev : shown));
          }
          // /path-pulse
        }
      };
      frameId = requestAnimationFrame(tick);

      // Gestures. A click picks the aircraft under it; on empty ground it tucks the Sheet, or lets go of the pick.
      // A drag slides the ground under the pointer; a right-drag, or a drag with a modifier key, turns
      // and tilts; the wheel zooms about the pointer. Two fingers pinch to zoom, twist to turn and move
      // up or down together to tilt. Sliding lets go of a followed flight; turning and zooming keep it.
      const pointers = new Map<number, { x: number; y: number }>();
      let dragged = 0;
      let turning = false;
      const local = (e: { clientX: number; clientY: number }) => {
        const rect = host.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
      };
      const userMove = (v: OrbitView) => {
        goalRef.current = null;
        // A drag or pinch turns the view itself; a button's bearing would turn it back.
        if (followRef.current) followRef.current.angle = null;
        moveTo(v);
        refreshRef.current = true;
      };
      /** Zooms by `factor`, keeping the ground under (x, y) in place; about the aircraft while following. */
      const zoomAt = (factor: number, x: number, y: number) => {
        // globe
        // A pinch that carried on past the hand back moves the map from here on; zooming out (wheel or
        // pinch) past the farthest the diorama goes hands over to the world map.
        const { mapLeading, outToMap, zoomOut } = actionsRef.current;
        const globe = mapLeading();
        if (globe) {
          globe.zoomNow(factor);
          return;
        }
        if (outToMap(factor)) {
          zoomOut(factor);
          return;
        }
        // /globe
        const from = scene.currentView;
        if (followRef.current) {
          const v = zoom(from, factor, scene.bounds);
          followRef.current.distance = v.distance;
          userMove(v);
          return;
        }
        const before = scene.groundAt(x, y);
        scene.setView(zoom(from, factor, scene.bounds));
        const after = scene.groundAt(x, y);
        const v = scene.currentView;
        userMove(before && after ? pan(v, before[0] - after[0], before[1] - after[1], scene.bounds) : v);
      };
      const slide = (from: { x: number; y: number }, to: { x: number; y: number }) => {
        const a = scene.groundAt(from.x, from.y);
        const b = scene.groundAt(to.x, to.y);
        if (!a || !b) return;
        actionsRef.current.clearFollow({ kind: "slide" }); // journey: sliding lets go of its flight
        userMove(pan(scene.currentView, a[0] - b[0], a[1] - b[1], scene.bounds));
      };
      const onDown = (e: PointerEvent) => {
        host.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, local(e));
        if (pointers.size === 1) {
          dragged = 0;
          turning = e.button === 2 || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey;
        }
      };
      const onMove = (e: PointerEvent) => {
        const prev = pointers.get(e.pointerId);
        if (!prev) return;
        const cur = local(e);
        // cameras
        // In a mode a drag looks around in it (round the aircraft, or from the tower cab) and a pinch
        // also moves in or out; a click still picks. Easing back to the orbit, a drag waits for it.
        const rig = rigRef.current;
        if (rig.active) {
          if (pointers.size === 2) {
            const other = [...pointers].find(([id]) => id !== e.pointerId)![1];
            const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
            const d1 = Math.hypot(cur.x - other.x, cur.y - other.y);
            const twist = Math.atan2(cur.y - other.y, cur.x - other.x) - Math.atan2(prev.y - other.y, prev.x - other.x);
            dragged = Infinity;
            // Each finger moves on its own event, so each tilts by half its rise.
            rig.lookBy({ bearingDeg: (-twist * 180) / Math.PI, pitchDeg: lookDrag(rig.mode, 0, (cur.y - prev.y) / 2).pitchDeg, zoom: d0 > 0 && d1 > 0 ? d0 / d1 : 1 });
          } else {
            dragged += Math.hypot(cur.x - prev.x, cur.y - prev.y);
            if (dragged > CLICK_PX) rig.lookBy(lookDrag(rig.mode, cur.x - prev.x, cur.y - prev.y));
          }
          refreshRef.current = true;
          pointers.set(e.pointerId, cur);
          return;
        }
        // /cameras
        if (pointers.size === 2) {
          const other = [...pointers].find(([id]) => id !== e.pointerId)![1];
          const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
          const d1 = Math.hypot(cur.x - other.x, cur.y - other.y);
          const twist = Math.atan2(cur.y - other.y, cur.x - other.x) - Math.atan2(prev.y - other.y, prev.x - other.x);
          dragged = Infinity;
          if (d0 > 0 && d1 > 0) zoomAt(d0 / d1, (cur.x + other.x) / 2, (cur.y + other.y) / 2);
          // Each finger moves on its own event, so each tilts by half its rise.
          userMove(turn(orbit(scene.currentView, 0, (cur.y - prev.y) / 2), (-twist * 180) / Math.PI));
        } else {
          dragged += Math.hypot(cur.x - prev.x, cur.y - prev.y);
          if (dragged > CLICK_PX) {
            if (turning) userMove(orbit(scene.currentView, cur.x - prev.x, cur.y - prev.y));
            else slide(prev, cur);
          }
        }
        pointers.set(e.pointerId, cur);
      };
      const onUp = (e: PointerEvent) => {
        if (!pointers.delete(e.pointerId)) return;
        if (pointers.size > 0 || dragged > CLICK_PX) return;
        const { x, y } = local(e);
        let best: string | null = null;
        let bestD = PICK_RADIUS;
        for (const entry of entries) {
          const p = scene.project(entry.scene.x, entry.scene.y, entry.scene.heightM);
          const d = Math.hypot(p.x - x, p.y - y);
          if (p.visible && d < bestD && (entry.scene.ghost ?? 0) < GHOSTED) {
            best = entry.aircraft.id;
            bestD = d;
          }
        }
        const { clearFollow, sheet } = actionsRef.current;
        if (best === null) {
          // Empty ground: a raised Sheet tucks, and a Tucked one lets the picked flight go, but never a followed one.
          if (sheet.mapTap({ picked: pickedRef.current !== null, following: pickedRef.current === (followRef.current?.id ?? journeyHexRef.current) })) pickedRef.current = null;
          refreshRef.current = true;
          return;
        }
        pickedRef.current = best;
        // journey: a pick of another flight lets go of it; a click on the flight itself keeps it.
        clearFollow({ kind: "pick", id: best }, best);
        sheet.picked();
        refreshRef.current = true;
      };
      const onCancel = (e: PointerEvent) => {
        pointers.delete(e.pointerId);
        dragged = Infinity;
      };
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? host.clientHeight : 1;
        const factor = Math.exp(Math.max(-60, Math.min(60, e.deltaY * unit)) * 0.004);
        // cameras: in a mode the wheel sets its distance (the tower's lens) within the mode's range.
        if (rigRef.current.active) {
          rigRef.current.lookBy({ bearingDeg: 0, pitchDeg: 0, zoom: factor });
          refreshRef.current = true;
          return;
        }
        // /cameras
        const { x, y } = local(e);
        zoomAt(factor, x, y);
      };
      const onMenu = (e: Event) => e.preventDefault();
      host.addEventListener("pointerdown", onDown);
      host.addEventListener("pointermove", onMove);
      host.addEventListener("pointerup", onUp);
      host.addEventListener("pointercancel", onCancel);
      host.addEventListener("wheel", onWheel, { passive: false });
      host.addEventListener("contextmenu", onMenu);

      setStatus("ready");
      teardown = () => {
        cancelAnimationFrame(frameId);
        unsubscribe();
        observer.disconnect();
        host.removeEventListener("pointerdown", onDown);
        host.removeEventListener("pointermove", onMove);
        host.removeEventListener("pointerup", onUp);
        host.removeEventListener("pointercancel", onCancel);
        host.removeEventListener("wheel", onWheel);
        host.removeEventListener("contextmenu", onMenu);
        if (sceneRef.current === scene) sceneRef.current = null;
        for (const { el } of labels) el.remove();
        scene.dispose();
      };
      if (stopped) teardown();
    })().catch((error: unknown) => {
      console.error("atc: scene failed to start", error);
      if (!stopped) setStatus("failed");
    });

    return () => {
      stopped = true;
      teardown();
    };
  }, [traffic, theme, airport, globeRef, leadRef, mapRef, journeyRef, journeyHexRef, mapStart, sheetFrame]);

  // journey: the followed flight's panel, in its card in a diorama and in a card of its own on the map.
  const journeyPanel = journey ? journeyView(journey) : null;
  const readout = useTrafficReadout(heard, chrome.counts?.tracked ?? 0);
  // The clock: the reader's own time on the map, the airport's in a Diorama (owner, 2026-12-02).
  const readerClock = useReaderClock();
  const timeBarClock = shownClock({ onMap, diorama: chrome.clock, reader: readerClock });
  // The Diorama's card: the flight the reader picked or follows. The featured one, with neither, has only its tag on the model.
  const dioramaCard = !onMap && (chrome.pick.id !== null || chrome.following) ? chrome.card : null;
  const onCard = dioramaCard && journey?.hex === dioramaCard.id ? journey : null;
  const mapCard = onMap && (!journeyPanel || backToNow?.kind === "flight") ? mapFlight : null;
  const showing: Showing = sheet.over ?? (overheadOpen && !mapCard ? "overhead" : onMap && journeyPanel && !overheadOpen ? "journey" : mapCard ? `card ${mapCard.id}` : dioramaCard ? `card ${dioramaCard.id}` : onMap ? "map" : "airport");
  const cameras = { camera: chrome.camera, available: chrome.cameras, onChange: chooseCamera };
  const total = readout === "ready" && chrome.counts && chrome.total !== null ? { shown: chrome.counts.tracked, total: chrome.total } : null;
  const notices = useNotices({ alerts, channel: onMap ? "map" : "airport", replaying: !onMap && !!chrome.replay && !chrome.replay.live, camera: world.enRouteNotice, traffic: traffic?.notice ?? null, radar, resume: world.resume.note, dismissResume: world.resume.dismiss });
  const airportTraffic = { airport, counts: chrome.counts, note: traffic?.notice ?? null, readout, metar, movements: chrome.movements, ops, column, onColumn: setColumn, filtered: filtersActive(filters), onSelect: selectFlight };
  const pane = () => {
    if (sheet.over === "search") return <SearchPane {...searchProps} />;
    if (sheet.over === "menu")
      return (
        <MenuPane
          onMap={onMap}
          filters={filters}
          options={chrome.options}
          readout={onMap ? chrome.inView : total}
          onFilters={onFilters}
          alerts={alerts}
          radar={radar}
          theme={theme}
          onTheme={onTheme}
          quality={quality}
          onQuality={chooseQuality}
          moved={chrome.moved || onMap}
          onZoom={zoomBy}
          onTurn={turnBy}
          onReset={resetView}
        />
      );
    // Overhead over a followed flight (its camera set aside): the list, or the card of an aircraft picked from it.
    if (overheadOpen && !mapCard) return <OverheadPane {...overheadProps()} />;
    if (onMap && journeyPanel && !overheadOpen) return <JourneyCard journey={journeyPanel} onStop={world.stopJourney} camera={world.enRoute} cameras={journey && enRouteOffered(journey.stage) ? EN_ROUTE_OFFERED : null} onCamera={world.chooseEnRoute} />;
    if (mapCard)
      return (
        <FlightCard
          card={mapFlightCard(mapCard)}
          phase={mapCard.lostAt !== null ? "Lost" : flightPhase({ onGround: mapCard.onGround, groundSpeedKt: mapCard.speedKt, verticalRateFpm: mapCard.verticalRateFpm })}
          // "Last seen 14:02" on a map card is in the zone of the map's clock beside it: the reader's (the airport's only in the server's render).
          note={lostNote(mapCard, clockFormat(readerClock?.timeZone ?? airport.timeZone)) ?? (mapCard.estimated ? ESTIMATES_NOTE : null)}
          unavailable={mapCard.lostAt !== null}
          here={airport.code}
          status={undefined}
          following={journey?.hex === mapCard.id}
          onFollow={followMapFlight}
          onClose={letGoOfPick}
        />
      );
    if (dioramaCard)
      return (
        <FlightCard
          card={dioramaCard}
          procedure={chrome.procedure}
          here={airport.code}
          status={nas}
          following={chrome.following}
          onFollow={follow}
          onClose={letGoOfPick}
          journey={onCard && journeyPanel}
          enRoute={onCard && enRouteOffered(onCard.stage) ? { camera: world.enRoute, cameras: EN_ROUTE_OFFERED, onChange: world.chooseEnRoute } : null}
        >
          <CameraSwitch {...cameras} />
          {/* A followed flight's card is not closed, so the airport is under it. */}
          {chrome.following && <AirportTraffic {...airportTraffic} />}
        </FlightCard>
      );
    // The counts, the wind, the legend and the camera modes are this airport's diorama's; on the map they go.
    if (onMap) return <MapPane inView={chrome.inView} airports={chrome.airports} onAirport={pickAirport} />;
    return <AirportPane traffic={airportTraffic} total={chrome.total} cameras={cameras} />;
  };
  return (
    <>
      {/* The frame loop owns the stage's opacity (handOver): React never writes it, so a lead changing
          hands mid-fade cannot blank it for a frame. A stage made while the map leads starts hidden. */}
      <div
        ref={(el) => {
          stageRef.current = el;
          if (!el || el.dataset.made) return;
          el.dataset.made = "1";
          if (leadRef.current.by === "map") el.style.opacity = "0";
        }}
        className="absolute inset-0"
        style={onMap ? { pointerEvents: "none" } : undefined}
      >
        <div
          ref={hostRef}
          tabIndex={0}
          role="application"
          aria-label={`3D model of ${airport.name} with live aircraft`}
          aria-describedby="atc-keys"
          onKeyDown={onKeyDown}
          className="absolute inset-0 touch-none outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:-outline-offset-4 focus-visible:outline-ink"
        />
        <p id="atc-keys" className="sr-only">
          Arrow keys slide the map, plus and minus zoom, Q and E turn, shift with the up and down arrows tilts. In the Tower, Drone and
          Approach views, drags and these keys look around without leaving the view; Escape or Reset view returns to Orbit.
        </p>
        <div ref={labelsRef} aria-hidden className="pointer-events-none absolute inset-0 select-none overflow-clip" />
        <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-visible">
          <line ref={leaderRef} strokeWidth="1.2" style={{ visibility: "hidden" }} />
        </svg>
        <div ref={beaconRef} aria-hidden className="pointer-events-none absolute left-0 top-0 size-0 will-change-transform" style={{ visibility: "hidden" }}>
          <div
            className="absolute rounded-full"
            style={{
              left: -BEACON_RADIUS_PX,
              top: -BEACON_RADIUS_PX,
              width: 2 * BEACON_RADIUS_PX,
              height: 2 * BEACON_RADIUS_PX,
              background: `${PALETTES[theme].dot}1f`,
              boxShadow: `inset 0 0 0 1.5px ${PALETTES[theme].dot}8c`,
            }}
          />
          <svg className="absolute left-0 top-0 overflow-visible" viewBox={`${-GLYPH_BOX / 2} ${-GLYPH_BOX / 2} ${GLYPH_BOX} ${GLYPH_BOX}`}>
            <path d={AIRCRAFT_GLYPH} fill={PALETTES[theme].dot} stroke={PALETTES[theme].halo} strokeWidth={3} paintOrder="stroke" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
        <div
          ref={tagRef}
          aria-hidden
          style={{ visibility: "hidden" }}
          className="pointer-events-none absolute left-0 top-0 flex flex-col rounded-sm bg-surface px-2 py-1 shadow-[0_0_0_1px_var(--color-hairline)] will-change-transform"
        >
          <span className="text-[11px] font-bold leading-tight text-ink" />
          <span className="text-[9.5px] leading-tight text-label" />
        </div>
      </div>

      {!hasWebGL2 && (
        <p className="absolute inset-x-6 top-1/2 mx-auto max-w-md -translate-y-1/2 rounded-lg bg-surface p-6 text-center text-[15px] leading-relaxed text-ink-2 shadow-[0_0_0_1px_var(--color-hairline)]">
          The 3D airport needs WebGL 2, which this browser does not offer. Try a current version of Chrome, Edge, Firefox or Safari.
        </p>
      )}
      {status === "failed" && (
        <p className="absolute inset-x-6 top-1/2 mx-auto max-w-md -translate-y-1/2 rounded-lg bg-surface p-6 text-center text-[15px] leading-relaxed text-ink-2 shadow-[0_0_0_1px_var(--color-hairline)]">
          The 3D airport could not start. Reload the page to try again.
        </p>
      )}

      {/* In the order they are seen, so the keyboard goes where the eye does. */}
      <TopBar airport={airport} onAirport={pickAirport} focusPicker={focusPicker} onMap={onMap} sheet={sheet} filtersOn={filtersActive(filters)} alertsOn={alerts.state === "on"}>
        <NoticeStrip notices={notices} />
      </TopBar>
      <MapButtons sheet={sheet} onZoom={zoomBy} />
      <MyLocationButton state={location.state} hidden={sheet.hidden} height={sheet.docked ? "docked" : sheet.height} onTap={tapMyLocation} />
      {overheadOpen && (mapCard || backToNow) && <BackFromHere label={mapCard ? "Back to Overhead" : `Back to ${backToNow!.label}`} height={sheet.docked ? "docked" : sheet.height} onBack={mapCard ? letGoOfPick : backFromHere} />}
      <Sheet control={sheet} showing={showing} foot={sheet.over === "search" ? null : <TimeBar clock={timeBarClock.time} zone={timeBarClock.zone} title={timeBarClock.title} replay={chrome.replay} onLive={replayLive} onRate={replayRate} onSeek={replaySeek} liveOnly={onMap || overheadOpen} share={<ShareControl getLink={shareThisView} getNote={shareNote} replaying={!onMap && !!chrome.replay && !chrome.replay.live} />} />}>
        {pane()}
      </Sheet>
      <ShowPanel sheet={sheet} />
      <Credits radar={radar} onMap={onMap} />
    </>
  );
}
