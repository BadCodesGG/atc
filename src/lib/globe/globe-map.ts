import { type GeoJSONSource, type JumpToOptions, LngLat, Map as MapLibreMap, Marker, type RasterTileSource, setWorkerUrl } from "maplibre-gl";
import { circleBounds, type Position, RADII_MI, writableView } from "../my-location";
import { AIRPORTS, type Airport } from "../airports";
import { aircraftLabel, AircraftLabels, clearSide, type Labelled, labelReach, type Side, type SubjectLabel } from "./aircraft-labels";
import { LABEL_ZOOM, labelOpacities } from "./map-labels";
import { type Read, recordFeedAnswer, recordFeedFailure, startFeed, summariseReads } from "../feed-health";
import { filtersActive, type Filters, Ghosts, GHOST_MS, matches, NO_FILTERS, type Subject } from "../filters";
import { type AirportCount, type Cell, cellOf, cellsCovering, countsNear, parseRegion, type RegionSnapshot, regionPath } from "../region";
import { pageAddress } from "../page-address";
import { withMapHash } from "../share-link";
import { drawnPixelRatio } from "../pixel-ratio";
import type { RadarFrame } from "../radar";
import type { FlightRoute } from "../routes";
import type { OrbitView } from "../scene/orbit";
import type { ThemeKey } from "../scene/theme";
import { type MapFeed, REGION_RECKON, type SharedSky, trackerFeed } from "../shared-sky";
import { PLAYBACK_DELAY, type TrackedAircraft, Tracker } from "../tracker";
import { routeArcs } from "./arcs";
import { toGeo, toLocal, type Origin } from "../geo";
import type { JourneyFeatures, JourneyFix } from "../journey-follow";
import { type EnRouteCamera, type Insets } from "./en-route";
import { EnRouteController } from "./en-route-controller";
import { AIRCRAFT_GLYPH, GLYPH_BOX } from "./aircraft-glyph";
import { finiteCamera, type GroundBounds, groundView, type Lens, type MapCamera, mapHashCamera, mapToOrbit, MAX_PITCH, orbitToMap, paddingFor, sameCamera, TILE, viewArea, worldFloor } from "./camera";
import { shiftClearOfCard } from "./clear-of-card";
import { airportFeatures, type ProcedurePiece, procedureFeatures } from "./features";
import { frameShift, freeBand, type Rect } from "./journey-frame";
import { type Band, globeCapable, Guide, revealChanged } from "./handover";
import { type FlightIdentity, isFlight, type MapFlight, markLost } from "./map-flight";
import { aircraftOpacity, arcOpacities, buildingHeight, FLOW_DASHES, journeyLineWidths, mapStyle, PALETTES, radarLayer, radarSource, ripple, SELECTION_DIM } from "./map-style";
import { pickAircraft, REACH_PX } from "./pick";
import { isEstimated, selectedPath, selectionFeatures } from "./selected-path";
import { TrackHistory } from "./track-history";
import type { WayAloftLayer } from "./way-aloft-layer";
import { classify as skyKind, countInView, MAP_ORIGIN, mergeRegions, type SkyFeatures, skyFeatures, militaryInView, skySubject, subjectsInView } from "./map-traffic";

/**
 * The world map under the diorama: MapLibre on OpenFreeMap's tiles, with every built airport and its
 * live count, the live aircraft once the view is down to a region, and the routes flown from the
 * built airports at country scale. Everything on it moves: the aircraft glide between reads (the same
 * Tracker the diorama uses), each airport's ripple beats, and the routes flow. It shares the diorama's
 * camera (the same lens, and the same view converted between the map's terms and the airport's metres),
 * so the two can hand over without a cut.
 */

/** The view the page opens on when the map leads and the address names none: the continental US. */
const START = { center: [-96, 38.5] as [number, number], zoom: 3.4 };
/** How often at most the map writes its camera into the address, ms (MapLibre's own hash wrote as often). */
const ADDRESS_MS = 300;
/** The map shows aircraft from this zoom in: about a few hundred kilometres across. */
const REGION_ZOOM = 5.5;
/** At most this many region cells are read for one view; a view wider than that shows airports only. */
const MAX_CELLS = 9;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** The widest circle Overhead offers, miles: the feed reads the cells it covers. */
const WIDEST_MI = Math.max(...RADII_MI);
/** How often the aircraft and the airport counts are read again while the map is in view. */
const REGION_MS = 10_000;
const COUNTS_MS = 60_000;
/** Seconds of flight each trail shows. */
const TRAIL_SECONDS = 75;
/** The live layers are redrawn this often, ms: smooth enough at map scale, and light on a phone. */
const FRAME_MS = 80;
/** The map steers a journey itself once no page has for this many of its frames. */
const PAGE_FRAMES = 2;
/** A position is added to each airborne aircraft's track this often, seconds: a minute of track is a handful of points, and thirty are well inside the bounds. */
const TRACK_STEP_S = 8;
/** How long the page waits for a flight a link names to appear in the traffic, ms. */
const WANTED_MS = 30_000;
/** How low the map comes down over a flight found anywhere (flyToFlight): well inside REGION_ZOOM, the airport picker's height. */
const FOUND_ZOOM = 9;
/** The map eases the selected aircraft clear of the card no more often than this, ms. */
const EASE_EVERY_MS = 1_500;
/** One beat of an airport's ripple, and one step of the routes' flow, ms. */
const BEAT_MS = 2_400;
const FLOW_STEP_MS = 90;

// MapLibre looks for its worker beside its own module, which the bundler has moved; this copy is put in
// public/ on install (scripts/maplibre-worker.mjs).
setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

type Counts = Partial<Record<Airport["code"], AirportCount>>;

/** The region cells the fixture recorded: round Atlanta and round Dallas-Fort Worth. */
const RECORDED_REGIONS: { cell: Cell; load: () => Promise<{ default: unknown }> }[] = [
  { cell: { latitude: 32, longitude: -84 }, load: () => import("../__fixtures__/adsblol_region_atl.json") },
  { cell: { latitude: 32, longitude: -96 }, load: () => import("../__fixtures__/adsblol_region_dfw.json") },
];
const RECORDED_ROUTES = [() => import("../__fixtures__/routes_atl.json"), () => import("../__fixtures__/routes_dfw.json")];

/** The renderer's own name, or null where the browser will not say: read once from a throwaway context. */
function rendererName(): string | null {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return null;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return typeof name === "string" ? name : null;
  } catch {
    return null;
  }
}

/** A small airliner seen from above, nose up, drawn once as a signed distance field so the style can colour it. */
function aircraftIcon(): ImageData {
  const size = GLYPH_BOX;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(size / 2, size / 2);
  ctx.fillStyle = "#000";
  // Fuselage, wings, tailplane: the shape the diorama's beacon draws too.
  ctx.fill(new Path2D(AIRCRAFT_GLYPH));
  return ctx.getImageData(0, 0, size, size);
}

/** The airport chip, as the page's own chips are: a rounded panel with a hairline ring, stretched to fit its text. */
function chipImage(key: ThemeKey): { data: ImageData; radius: number; size: number } {
  const p = PALETTES[key];
  const size = 48;
  const radius = 16;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.beginPath();
  ctx.roundRect(1.5, 1.5, size - 3, size - 3, radius - 2);
  ctx.fillStyle = p.chip;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = p.chipRing;
  ctx.stroke();
  return { data: ctx.getImageData(0, 0, size, size), radius, size };
}

export interface GlobeOptions {
  theme: ThemeKey;
  /** The airport whose diorama the map hands over to: the origin of the scene's metres. */
  airport: Airport;
  /** Read the recorded regions and routes instead of the live feed. */
  fixture: boolean;
  /** Keep a 3D camera whatever its frame rate (the smokes' software GL draws a few frames a second); a WebGL failure still returns to Map. */
  holdFrameRate?: boolean;
  /** The graphics tier's cap on the pixel ratio, read every frame. */
  pixelCap: () => number;
}

/** The approach's end is kept in view with the aircraft only within this, metres: farther out the journey's own shot stands. */
const FRAME_RANGE_M = 90_000;
/** One step of zooming out to fit them is never more than this share of the way (a factor in scale). */
const FRAME_STEP = 0.25;
/** On the map, a selected flight's approach or climb-out is whole within this many metres of its airport, and gone by `far`: region zoom shows tens of kilometres. */
const MAP_PATH_FADE = { near: 8000, far: 30_000 } as const;

export class GlobeMap {
  readonly map: MapLibreMap;
  /** The map's element, kept apart from the map: MapLibre asks for camera updates while it is still being made. */
  private readonly container: HTMLElement;
  private airport: Airport;
  private readonly fixture: boolean;
  private theme: ThemeKey;
  /** Whether the world view may be a globe here (a GPU that draws it whole). */
  readonly globe: boolean;
  /** The frame both cameras draw into; kept current by the page. */
  private lens: Lens = { height: 1, fovDeg: 22 };
  /** While set, a zoom in over the airport is drawn toward its framed view (see handover.ts). */
  private guideTo: { home: OrbitView; band: Band } | null = null;
  private readonly guidance = new Guide();
  /** Set while the diorama moves the map, so its moves are not guided back. */
  private following = false;
  private active = true;
  private reveal = -1;
  /** Whether the journey's lines are at their 3D widths (journeyLineWidths); null when the style is fresh and has its own. */
  private journeyWide: boolean | null = null;
  /** In a 3D camera, the way left drawn in the air (way-aloft-layer.ts, loaded on the first 3D frame); whether it is loading, or failed for good; the theme it is coloured for. */
  private aloft: WayAloftLayer | null = null;
  private aloftLoading = false;
  private aloftFailed = false;
  private aloftTheme: ThemeKey | null = null;
  /** Whether the way left is drawn in the air, the map's own lines for it hidden; null when the style is fresh. */
  private journeyAloft: boolean | null = null;
  private rise = -1;
  /** The camera `follow` last asked the map for, and the one the map made of it (its own limits can move it). */
  private followed: { asked: MapCamera; made: MapCamera } | null = null;
  /** Lines learned while the map is hidden, which would repaint it: drawn when it next shows (drawOwed). */
  private readonly owed = { procedure: false, arcs: false };
  private counts: Counts = {};
  private readonly routes = new Map<string, FlightRoute>();
  /**
   * The aircraft the map draws: live, the World map's feed of the page's shared sky (setSky), which the region
   * reads fill alongside the airport feed and the journey's reads; with the fixture, a tracker of the map's own
   * holding the recorded regions as one moment, flown on.
   */
  private traffic: MapFeed;
  /**
   * The map's own tracker, behind `traffic` with the fixture (and live until setSky): the recorded regions as
   * one moment. Kept as a field, not only in `traffic`'s closure, so scripts/smoke-map-select.mjs can take an
   * aircraft out of the fixture's sky.
   */
  private readonly ownTracker: Tracker;
  /** The page's shared sky, once the page has given it (live only). */
  private sharedSky: SharedSky | null = null;
  /** The moment the traffic is drawn at, on the feed's clock: the shared sky's frame time; for the fixture, the recorded moment running on from when the page opened. */
  private trafficTime: () => number = () => Date.now() / 1000;
  private recorded: RegionSnapshot[] | null = null;
  private readonly timers: number[] = [];
  private regionRequest = 0;
  private frame = 0;
  /** The pending address write's timer (writeAddress), 0 when none is pending. */
  private addressTimer = 0;
  private lastFrame = 0;
  private flowStep = -1;
  private skyDrawn = false;
  /** Whether the map's LIVE dot is held current: zoomed out past the aircraft, nothing it shows is a live read. */
  private feedHeld = true;
  private inView: { shown: number; total: number } | null = null;
  /** What the filters read of the aircraft drawn in view, for the lists they offer. */
  private viewSubjects: Subject[] = [];
  /** The military aircraft drawn in view, for the alerts, and which view they are of: it counts up each time the map comes to rest somewhere new. */
  private viewMilitary: { id: string; callsign: string | null; typeCode: string | null }[] = [];
  private viewNumber = 0;
  /** What the reader has narrowed the traffic to, and how far each aircraft is faded out for it. */
  private filters: Filters = NO_FILTERS;
  private readonly ghosts = new Ghosts();
  private lastSkyAt = 0;
  /** The followed flight (gate to gate): its hex, left out of the traffic so it is not drawn twice, and what the map draws for it. */
  private journeyHex: string | null = null;
  /** The followed flight is drawing its own published procedure (setJourney), so the diorama's path for it is not drawn under it. */
  private journeyProcedure = false;
  private journeyData: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
  /** The aircraft's labels, kept between frames. */
  private readonly labels = new AircraftLabels();
  /** The side the selected and the followed flight's labels stand on (clearSide). */
  private readonly sides: { selected: Side | null; journey: Side | null } = { selected: null, journey: null };
  /** The followed flight as the journey last gave it, and the label the map last wrote for it. */
  private journeyFlight: { label: Labelled; at: [number, number] } | null = null;
  private journeyLabel: SubjectLabel | null = null;
  /** The weather radar frame the map draws, or null with the layer off. */
  private radar: RadarFrame | null = null;
  /** What the page has seen of each aircraft's track while the map was up, and when a position was last added to it. */
  private readonly history = new TrackHistory();
  private lastTrack = -Infinity;
  /** The selected aircraft (a click on the map), what the card prints of it, and who is told when that changes. */
  private selectedId: string | null = null;
  /** The same, when the page's link selected it (linkedId). */
  private linked: string | null = null;
  private selectionJson = "";
  private onSelection: ((flight: MapFlight | null) => void) | null = null;
  private selectionData: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
  /** What the card last printed: kept when the aircraft leaves the feed, which it then marks lost. */
  private lastFlight: MapFlight | null = null;
  /** A flight a link or the search names (its hex where known, else its callsign), selected once the traffic shows it, until this time (ms). */
  private wanted: { flight: FlightIdentity; until: number; link: boolean } | null = null;
  /** The aircraft under the pointer, who is not selected: a ring is drawn round it. */
  private hoverId: string | null = null;
  /** Whether the reader has moved the map since the selection: the map then leaves the camera alone. */
  private userMoved = false;
  private lastEase = 0;
  private onTap: ((id: string | null) => boolean) | null = null;
  /** The Sheet's box on screen, for keeping the selected aircraft clear of it. */
  private cardRect: (() => DOMRect | null) | null = null;
  /** On a phone, the journey's card and the controls round the foot of the map (null elsewhere): the band between them is where the flight is kept. */
  private frameBand: (() => DOMRect | null) | null = null;
  /** The padding that puts the map's centre where the diorama draws the point it looks at (setAnchor): the map's own, which a 3D camera eases from. */
  private anchorPadding: Insets = { top: 0, bottom: 0, left: 0, right: 0 };
  /**
   * The airport a pick is flying the map to (flyToward, then the landing flyTo), until the flight ends or
   * the reader takes the map: the page lands on no other airport meanwhile (switchesToLanding).
   */
  private flying: Airport["code"] | null = null;
  /** The frame after a moveend that judges whether the map has come to rest (the constructor's moveend listener). */
  private settle = 0;
  /** The followed aircraft as drawn and the end of its approach where it has one, [longitude, latitude], to keep in that band; empty with no aircraft drawn. */
  private framing: [number, number][] = [];
  /** The aircraft drawn last frame, which a click is matched against. */
  private drawn: SkyFeatures["aircraft"]["features"] = [];
  /** The selected flight's approach or climb-out (procedureFeatures), kept across theme changes. */
  private procedureData: { type: "FeatureCollection"; features: ProcedurePiece[] } = { type: "FeatureCollection", features: [] };
  private procedureOf: { path: Parameters<typeof procedureFeatures>[0]; origin: Origin; owner: string | null } | null = null;
  /** Steers the camera each frame while set (a journey on the map), and the frame it last ran for. */
  private driver: ((now: number) => void) | null = null;
  private driven = -1;
  /** The map's own frames, and the last one a page steered in (drive's `byPage`). */
  private frames = 0;
  private pageDrove = -Infinity;
  /** Told when the reader moves the map by hand. */
  private onUserMove: (() => void) | null = null;
  /** The En-route view (en-route-controller.ts): the camera framing the followed flight, Map or a 3D one, and all its state. */
  private readonly enRoute: EnRouteController;

  private readonly pixelCap: () => number;

  constructor(container: HTMLElement, options: GlobeOptions) {
    this.container = container;
    this.airport = options.airport;
    this.fixture = options.fixture;
    this.pixelCap = options.pixelCap;
    this.theme = options.theme;
    this.globe = globeCapable(rendererName());
    // The fixture's recorded regions, and live an empty map until the page gives it its shared sky's feed.
    const own = new Tracker({ deadReckonMax: options.fixture ? Infinity : REGION_RECKON });
    this.ownTracker = own;
    this.traffic = trackerFeed(own);
    // The address carries the map's camera, so a reload or a shared link opens on the same view: read here and
    // written by the map itself (writeAddress), not by MapLibre's own hash, which would write an En-route 3D
    // camera's view past level, a view the map refuses on the reload and opens on the world instead.
    const named = mapHashCamera(window.location.hash);
    this.map = new MapLibreMap({
      container,
      style: mapStyle(options.theme, { globe: this.globe }),
      center: named ? [named.lng, named.lat] : START.center,
      zoom: named?.zoom ?? START.zoom,
      bearing: named?.bearing ?? 0,
      pitch: named?.pitch ?? 0,
      // The diorama tilts from 12 to 88 degrees above the ground: 78 to 2 degrees of pitch. This app's own
      // limit (MAX_PITCH), not MapLibre's; an En-route 3D camera raises it past level while it is on
      // (EN_ROUTE_MAX_PITCH, en-route-controller.ts) and puts it back on Map.
      maxPitch: MAX_PITCH,
      pixelRatio: drawnPixelRatio(window.devicePixelRatio, options.pixelCap()),
      attributionControl: { compact: true },
      transformCameraUpdate: (next) => this.guideUpdate(next),
    });
    // A style loaded whole (a theme it could not diff to, a WebGL context restored) is drawn as it was written: the reveal is set on it again.
    this.map.on("style.load", () => this.forgetReveal());
    // MapLibre 6 asks a resolver for an image the style names before drawing without it (and warns).
    this.map.setMissingStyleImageResolver((id) => {
      if (this.map.hasImage(id)) return;
      if (id === "aircraft") this.map.addImage("aircraft", aircraftIcon(), { sdf: true, pixelRatio: 2 });
      const chip = /^chip-(light|dark|satellite)$/.exec(id);
      if (chip) {
        const { data, radius, size } = chipImage(chip[1] as ThemeKey);
        this.map.addImage(id, data, { pixelRatio: 2, stretchX: [[radius, size - radius]], stretchY: [[radius, size - radius]], content: [radius / 2, radius / 2, size - radius / 2, size - radius / 2] });
      }
    });
    // A journey moves the map every frame: its traffic is read on the timer then, not on every move.
    this.map.on("moveend", () => {
      this.viewNumber++;
      this.writeAddress();
      if (!this.driver) void this.loadRegion();
      // Judged a frame later: a movement interrupted by the next one (flyToward by the landing flyTo) fires its
      // moveend inside the call that starts the next, before that one is under way.
      cancelAnimationFrame(this.settle);
      this.settle = requestAnimationFrame(() => {
        if (this.map.isMoving()) return;
        this.flying = null;
        this.applyAnchor();
      });
    });
    // The view it opened on into the address at once, and an address edited by hand (or Back) taken up, as MapLibre's own hash did.
    this.writeAddress();
    window.addEventListener("hashchange", this.onHashChange);
    // Its lost WebGL context and its drags it watches itself.
    this.enRoute = new EnRouteController(
      {
        map: this.map,
        container,
        airport: () => this.airport,
        theme: () => this.theme,
        place: (camera) => this.jump(camera),
        band: () => this.band(),
        padding: () => this.anchorPadding,
      },
      options.holdFrameRate ?? false,
    );
    this.map.on("click", (e) => this.pick(e.point, e.originalEvent));
    this.map.on("mousemove", (e) => this.hover(e.point));
    this.map.on("mouseout", () => this.hover(null));
    // A drag, wheel or pinch carries an original event; the page's own moves do not.
    this.map.on("movestart", (e) => {
      if ((e as { originalEvent?: unknown }).originalEvent) {
        this.userMoved = true;
        this.flying = null;
        this.onUserMove?.();
      }
    });
    this.map.on("load", () => {
      this.applyRadar();
      // A 3D camera picked before the style had loaded.
      this.enRoute.apply();
      this.draw();
      // A procedure learned before the style had loaded, and owed by a reveal that came before it too.
      this.drawProcedure();
      void this.loadCounts();
      void this.loadRegion();
      void this.loadRecordedRoutes();
    });
    this.timers.push(
      window.setInterval(() => void this.loadRegion(), REGION_MS),
      window.setInterval(() => void this.loadCounts(), COUNTS_MS),
    );
    // A hidden tab's timers are throttled: back in view, read at once, so the map's dot recovers in one read.
    document.addEventListener("visibilitychange", this.onShown);
    this.frame = requestAnimationFrame(this.tick);
  }

  /** The map's camera now. */
  get camera(): MapCamera {
    const c = this.map.getCenter();
    return { lng: c.lng, lat: c.lat, zoom: this.map.getZoom(), bearing: this.map.getBearing(), pitch: this.map.getPitch() };
  }

  /** The map's camera as the diorama's orbit, in the airport's metres. */
  get view(): OrbitView {
    return mapToOrbit(this.camera, this.airport, this.lens);
  }

  /**
   * The ground in view, as its edges in degrees (east runs past 180 across the antimeridian): the one seam every
   * "in view" reads (the header's count, the filters' options, the alerts, the region's traffic). On Map the map's
   * own bounds; while an En-route 3D camera has the flight, the ground the journey's flat Map shot would show
   * (viewArea), so the count and the alerts are as on Map.
   */
  viewBounds(): GroundBounds {
    const b = this.map.getBounds();
    const own = { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
    const shot = this.flatShot;
    const container = this.map.getContainer();
    const frame = { width: container.clientWidth, height: container.clientHeight, fovDeg: this.map.getVerticalFieldOfView() };
    return viewArea(own, shot && frame.width > 0 && frame.height > 0 ? { camera: shot, frame, padding: this.anchorPadding } : null);
  }

  /** While an En-route 3D camera has the flight (its share above 0), the journey's flat Map camera, which "in view" reads; null on Map. */
  private get flatShot(): MapCamera | null {
    return this.enRouteBlend > 0 ? this.enRoute.journeyCamera : null;
  }

  /** How many aircraft the map draws in view; null while it is zoomed out past them or has read none. */
  get aircraftInView(): { shown: number; total: number } | null {
    return this.inView;
  }

  /** What the filters read of the aircraft drawn in view, whatever they leave showing. */
  get subjectsInView(): Subject[] {
    return this.viewSubjects;
  }

  /** The military aircraft drawn in view, and the number of the view they are in. */
  get militaryInView(): { view: number; list: readonly { id: string; callsign: string | null; typeCode: string | null }[] } {
    return { view: this.viewNumber, list: this.viewMilitary };
  }

  private routeOf(callsign: string | null): FlightRoute | null {
    return (callsign && this.routes.get(callsign)) || null;
  }

  /** Told when the selected flight, or what its card prints, changes; null once nothing is selected. */
  setSelectionListener(listener: ((flight: MapFlight | null) => void) | null): void {
    this.onSelection = listener;
  }

  /** Selects the aircraft with this hex, or clears the selection with null: its path is drawn, and the rest of the traffic stands back. */
  select(id: string | null): void {
    if (id === this.selectedId) return;
    this.selectedId = id;
    this.linked = null;
    this.sides.selected = null;
    this.wanted = null;
    this.userMoved = false;
    this.lastEase = 0;
    this.history.pin(id);
    if (id) this.setHover(null);
    else {
      this.selectionData = { type: "FeatureCollection", features: [] };
      this.map.getSource<GeoJSONSource>("selected")?.setData(this.selectionData);
      this.setSelection(null);
    }
    this.drawOrOweProcedure();
    this.applyDim();
  }

  /** The hex of the flight selected on the map, the moment it is selected (its card's figures follow on the next draw); null with none. */
  get selected(): string | null {
    return this.selectedId;
  }

  /** The selected flight, when the page's link selected it and not the reader. */
  get linkedId(): string | null {
    return this.linked;
  }

  /** Selects the flight with this callsign (or hex, upper case, where it has none) as soon as the traffic shows it: a link's flight. */
  selectCallsign(callsign: string): void {
    this.wanted = { flight: { hex: null, callsign }, until: Date.now() + WANTED_MS, link: true };
  }

  /**
   * A flight found anywhere (the search's flight elsewhere): the map lets go of what it had selected,
   * flies to where the flight is, low enough to read the traffic there, and selects it as soon as the
   * traffic shows it (isFlight); with nothing to know it by, the map only flies there.
   */
  flyToFlight(flight: FlightIdentity & { latitude: number; longitude: number }): void {
    this.select(null);
    const { hex, callsign } = flight;
    if (hex || callsign) this.wanted = { flight: { hex, callsign }, until: Date.now() + WANTED_MS, link: false };
    this.map.flyTo({ center: [flight.longitude, flight.latitude], zoom: FOUND_ZOOM, bearing: 0, pitch: 45, duration: 2500 });
  }

  /** The strip of map the Sheet leaves, on screen (lib/sheet.ts freeStrip): the followed aircraft is kept in it. */
  setFrameBand(band: (() => DOMRect | null) | null): void {
    this.frameBand = band;
  }

  /** Asked of each click or tap, with the aircraft it takes (null for empty map): whether the map selects that. */
  setTap(tap: (id: string | null) => boolean): void {
    this.onTap = tap;
  }

  /** Where the Sheet is on screen, so the selected aircraft is kept clear of it; null stops that. */
  setCardRect(rect: (() => DOMRect | null) | null): void {
    this.cardRect = rect;
  }

  /** The selected aircraft's place, or null while it is not drawn. */
  get selectedAt(): { latitude: number; longitude: number } | null {
    const f = this.drawn.find((x) => x.properties.id === this.selectedId);
    return f ? { latitude: f.geometry.coordinates[1], longitude: f.geometry.coordinates[0] } : null;
  }

  /** The aircraft drawn in view that a click can take, on screen. */
  private screenPoints() {
    return this.drawn.filter((f) => !f.properties.muted).map((f) => {
      const p = this.map.project(f.geometry.coordinates);
      return { id: f.properties.id, x: p.x, y: p.y };
    });
  }

  /** The pointer is over `at` (CSS pixels), or has left the map (null): the aircraft it would take is ringed. */
  private hover(at: { x: number; y: number } | null): void {
    const over = at && this.active && this.map.getZoom() >= REGION_ZOOM ? pickAircraft(this.screenPoints(), at, REACH_PX.pointer) : null;
    this.setHover(over !== this.selectedId ? over : null);
  }

  private setHover(id: string | null): void {
    if (id === this.hoverId) return;
    this.hoverId = id;
    this.map.getCanvas().style.cursor = id ? "pointer" : "";
    this.drawHover();
  }

  private drawHover(): void {
    const f = this.hoverId ? this.drawn.find((x) => x.properties.id === this.hoverId) : null;
    // It follows the aircraft as it moves, and goes when the aircraft does.
    if (this.hoverId && !f) this.setHover(null);
    this.map.getSource<GeoJSONSource>("hover")?.setData({ type: "FeatureCollection", features: f ? [{ type: "Feature", geometry: f.geometry, properties: {} }] : [] });
  }

  /** A click or tap on the map: the aircraft nearest it within reach is selected, and empty map clears the selection, if the page agrees (setTap). */
  private pick(at: { x: number; y: number }, event: Event | undefined): void {
    if (!this.active) return;
    const touch = (event as { pointerType?: string } | undefined)?.pointerType === "touch" || window.matchMedia("(pointer: coarse)").matches;
    const id = this.map.getZoom() < REGION_ZOOM ? null : pickAircraft(this.screenPoints(), at, touch ? REACH_PX.touch : REACH_PX.pointer);
    if (this.onTap?.(id) ?? true) this.select(id);
  }

  /** Narrows the aircraft drawn to those that pass; the rest fade to a hint. */
  setFilters(filters: Filters): void {
    this.filters = filters;
  }

  /** How many aircraft are at each airport, as the map last read them. */
  get airportCounts(): Counts {
    return this.counts;
  }

  /** The airport the map hands over to. */
  get airportCode(): Airport["code"] {
    return this.airport.code;
  }

  /** Hands over to another airport's diorama from now on: its metres become the camera's. */
  setAirport(airport: Airport): void {
    if (airport.code === this.airport.code) return;
    this.airport = airport;
    this.guidance.release();
  }

  /** The frame's height and the diorama's lens: the map takes the same field of view, so a metre is the same size in both. */
  setLens(lens: Lens): void {
    // A frame with no height (a hidden tab) has no lens to share: every conversion through it would be NaN.
    if (!(lens.height > 0)) return;
    this.lens = lens;
    if (Math.abs(this.map.getVerticalFieldOfView() - lens.fovDeg) > 1e-6) this.map.setVerticalFieldOfView(lens.fovDeg);
  }

  /** Where on screen (CSS pixels) the diorama draws the point it looks at: the map puts its centre there too. */
  setAnchor(anchor: { x: number; y: number }): void {
    const want = paddingFor(anchor, this.map.getContainer().clientWidth, this.map.getContainer().clientHeight);
    this.anchorPadding = want;
    this.applyAnchor();
  }

  /**
   * Gives the map the anchor's padding, unless the map is moving: setPadding is a jumpTo, which would stop
   * a flight under way (a pick's flyToward, the landing flyTo) or the inertia of a drag. The movement's own
   * end (moveend) applies it instead, and the page's flights carry it in their options.
   */
  private applyAnchor(): void {
    // A 3D camera sets the padding itself each frame (EnRouteController.steer), from this one.
    if (this.enRoute.in3D || this.map.isMoving()) return;
    const want = this.anchorPadding;
    const have = this.map.getPadding();
    if (Math.abs(want.left - (have.left ?? 0)) + Math.abs(want.right - (have.right ?? 0)) + Math.abs(want.top - (have.top ?? 0)) + Math.abs(want.bottom - (have.bottom ?? 0)) < 0.5) return;
    this.following = true;
    this.map.setPadding(want);
    this.following = false;
  }

  /** The airport a pick is flying the map to, while that flight is under way; null otherwise. */
  get flyingTo(): Airport["code"] | null {
    return this.flying;
  }

  /** Draws zooms into the band over the airport toward `home`; null stops it. */
  setGuide(guideTo: { home: OrbitView; band: Band } | null): void {
    this.guideTo = guideTo;
  }

  /**
   * The diorama hands the camera back: the map carries on from its view (brought down to the ground along
   * its line of sight, the only thing the map can look at), unguided until it leaves the band.
   */
  handBack(view: OrbitView): void {
    this.guidance.release();
    this.follow(groundView(view));
  }

  /** Moves the map to `view`, given in `origin`'s metres and aimed at a point at its height: the camera that follows a flight. */
  followView(view: OrbitView, origin: Origin): void {
    const [lat, lon] = toGeo(origin, view.target[0], view.target[1]);
    this.follow(groundView({ ...view, target: toLocal(this.airport, lat, lon) }));
  }

  /** Steers the camera every frame while set, before the map is drawn; null hands it back to the reader. */
  setDriver(driver: ((now: number) => void) | null): void {
    this.driver = driver;
    // Another journey's camera, or none: one set aside is never given back over it.
    this.parkedDriver = null;
  }

  /**
   * Runs the driver for this frame, once however many callers ask. A page drawing an airport over the
   * map steers it itself (`byPage`), after it has seen where its diorama draws the flight this frame;
   * the map's own loop steers only while no page has for a few frames.
   */
  drive(now: number, byPage = false): void {
    if (byPage) this.pageDrove = this.frames;
    if (!this.driver || now === this.driven) return;
    this.driven = now;
    this.driver(now);
  }

  /** Called when the reader moves the map by hand (a journey lets go of the camera then). */
  setUserMove(listener: (() => void) | null): void {
    this.onUserMove = listener;
  }

  /** The En-route view's camera: Map, or a 3D one. */
  get enRouteCamera(): EnRouteCamera {
    return this.enRoute.chosen;
  }

  /** How far the view is into the 3D camera this frame (0 flat, 1 all 3D), smoothed as the camera is: the Handover's crossfade gives way by as much. */
  get enRouteBlend(): number {
    return this.enRoute.blend;
  }

  /**
   * The camera a journey's Handover reads: in the 3D view the journey's own Map shot (where the flat map
   * would stand), so the Handover judges the flight's ends as it does on the flat map; otherwise the map's.
   */
  get journeyView(): OrbitView {
    return this.enRoute.journeyShot ?? this.view;
  }

  /** The map camera of that shot: in the 3D view the journey's own flat Map camera (the map's own centre is down the 3D camera's line of sight); otherwise the map's. */
  get journeyCamera(): MapCamera {
    return this.enRoute.journeyCamera ?? this.camera;
  }

  /** Told when the 3D view gives way to Map by itself (a WebGL failure, a frame rate that stays low), with the notice to show; null stops it. */
  setEnRouteFallback(listener: ((notice: string) => void) | null): void {
    this.enRoute.setFallback(listener);
  }

  /**
   * How much of a 3D camera the Handover leaves the view, this frame (enRouteShare): 1 between the two ends,
   * easing to 0 at the Handover band, so the 3D camera eases into the journey's own shot there.
   */
  setEnRouteShare(share: number): void {
    this.enRoute.setShare(share);
  }

  /**
   * A journey's map takes the flight from a Diorama: the view starts flat (the Handover band is all round it),
   * whatever the last journey left, and the page's share takes it from the next frame.
   */
  startEnRoute(): void {
    this.enRoute.start();
  }

  /** Picks the En-route view's camera (EnRouteController.choose); `atOnce` drops the 3D view straight away. */
  setEnRouteCamera(camera: EnRouteCamera, atOnce = false): void {
    this.enRoute.choose(camera, atOnce);
  }

  /** Frames the followed flight in the En-route view for this frame (EnRouteController.steer); false while the view is flat. */
  steerEnRoute(fix: JourneyFix, mapShot: OrbitView, frame: Origin, now: number): boolean {
    return this.enRoute.steer(fix, mapShot, frame, now);
  }

  /** Moves the map's camera as the page's own move (the diorama's, a journey's): not guided back toward the airport. */
  private jump(camera: JumpToOptions): void {
    this.following = true;
    this.map.jumpTo(camera);
    this.following = false;
  }

  /** The followed flight, drawn over the traffic and left out of it; null clears it. */
  setJourney(hex: string | null, features: JourneyFeatures | null): void {
    if (hex !== this.journeyHex) {
      this.sides.journey = null;
      this.journeyLabel = null;
    }
    this.journeyHex = hex;
    // The followed flight is drawn apart from the traffic and has its own card: a selection of it is over.
    if (hex && hex === this.selectedId) this.select(null);
    this.journeyFlight = hex && features?.flight && features.aircraft ? { label: { ...features.flight, id: hex }, at: features.aircraft } : null;
    const out: GeoJSON.Feature[] = [];
    if (features) {
      if (features.left.length > 1) out.push({ type: "Feature", geometry: { type: "LineString", coordinates: features.left }, properties: { part: "left" } });
      if (features.flown.length > 1) out.push({ type: "Feature", geometry: { type: "LineString", coordinates: features.flown }, properties: { part: "flown" } });
      if (features.climbOut.length > 1) out.push({ type: "Feature", geometry: { type: "LineString", coordinates: features.climbOut }, properties: { part: "climb-out" } });
      if (features.approach.length > 1) out.push({ type: "Feature", geometry: { type: "LineString", coordinates: features.approach }, properties: { part: "approach" } });
      if (features.aircraft) out.push({ type: "Feature", geometry: { type: "Point", coordinates: features.aircraft }, properties: { part: "aircraft", track: features.headingDeg, ...this.journeyLabel } });
    }
    this.journeyData = { type: "FeatureCollection", features: out };
    this.map.getSource<GeoJSONSource>("journey")?.setData(this.journeyData);
    // Wider in a 3D camera, where the way left lies far below on the ground; set when the camera changes, not each frame.
    if (this.enRoute.in3D !== this.journeyWide) {
      this.journeyWide = this.enRoute.in3D;
      for (const [id, width] of journeyLineWidths(this.journeyWide)) this.map.setPaintProperty(id, "line-width", width);
    }
    this.drawAloft(features);
    const own = !!features && (features.climbOut.length > 1 || features.approach.length > 1);
    if (own !== this.journeyProcedure) {
      this.journeyProcedure = own;
      this.drawOrOweProcedure();
    }
    const end = features?.approach.at(-1);
    this.framing = features?.aircraft ? (end ? [features.aircraft, end] : [features.aircraft]) : [];
    // A 3D camera frames the flight itself.
    if (!this.enRoute.in3D) this.keepInBand();
  }

  /**
   * In a 3D camera the way left is drawn in the air (way-aloft-layer.ts, loaded on the first 3D frame, under the
   * aircraft's layer) in place of the map's own lines for it on the ground, which Side, looking level, would not see.
   * On Map, or if the layer cannot draw, the map's lines draw it as before.
   */
  private drawAloft(features: JourneyFeatures | null): void {
    const map = this.map;
    if (!map.getLayer("journey-left")) return;
    const on = this.enRoute.in3D && !this.aloftFailed;
    if (on && !this.aloft && !this.aloftLoading) {
      this.aloftLoading = true;
      void import("./way-aloft-layer")
        .then(({ WayAloftLayer }) => {
          this.aloft = new WayAloftLayer(() => (this.aloftFailed = true));
        })
        .catch((error: unknown) => {
          console.warn("atc: the way left in the air failed to load", error);
          this.aloftFailed = true;
        })
        .finally(() => (this.aloftLoading = false));
    }
    const layer = this.aloft;
    let drawn = !!layer && !!map.getLayer(layer.id);
    if (layer && on && !drawn) {
      try {
        map.addLayer(layer, map.getLayer(layer.under) ? layer.under : undefined);
        drawn = true;
      } catch (error) {
        console.warn("atc: the way left in the air failed to start", error);
        this.aloftFailed = true;
      }
    } else if (layer && !on && drawn) {
      map.removeLayer(layer.id);
      drawn = false;
    }
    if (layer && drawn) {
      if (this.aloftTheme !== this.theme) {
        this.aloftTheme = this.theme;
        layer.setTheme(this.theme);
      }
      // It gives way to the destination's Diorama as the map's lines do (setReveal).
      layer.setOpacity(this.reveal < 0 ? 1 : 1 - this.reveal);
      layer.setWay(features?.aloft ?? null);
    }
    if (drawn !== this.journeyAloft) {
      this.journeyAloft = drawn;
      for (const id of ["journey-left", "journey-procedure", "journey-procedure-casing"]) map.setLayoutProperty(id, "visibility", drawn ? "none" : "visible");
    }
  }

  /** The free band in the strip of map the Sheet leaves, in the map's own pixels; null with no strip given. */
  private band(): Rect | null {
    const strip = this.frameBand?.();
    if (!strip) return null;
    const box = this.container.getBoundingClientRect();
    return freeBand({ left: strip.left - box.left, right: strip.right - box.left, top: strip.top - box.top, bottom: strip.bottom - box.top });
  }

  /**
   * On a phone, moves the map so the followed aircraft stands in the band between the card and the
   * controls, rather than under the card; with an approach drawn and the aircraft near enough to see it
   * with, zooms out so the approach's threshold end stands there too. After the journey's own camera for the frame, which is set afresh every frame, so it never
   * pulls against the reader: a drag or a wheel ends the journey's steering and with it this.
   */
  private keepInBand(): void {
    const band = this.framing.length ? this.band() : null;
    if (!band) return;
    // An approach too far off to frame with the aircraft leaves the aircraft alone in the band.
    const [aircraft, end] = this.framing;
    const framed = end && Math.hypot(...toLocal({ latitude: aircraft[1], longitude: aircraft[0] }, end[1], end[0])) <= FRAME_RANGE_M ? this.framing : [aircraft];
    this.following = true;
    for (let i = 0; i < 3; i++) {
      const first = frameShift(framed.map((c) => this.map.project(c)), band);
      if (first.scale < 0.99) this.map.jumpTo({ zoom: this.map.getZoom() + Math.log2(Math.max(first.scale, FRAME_STEP)) });
      const { dx, dy } = frameShift(framed.map((c) => this.map.project(c)), band);
      if (Math.hypot(dx, dy) >= 1) this.map.panBy([-dx, -dy], { duration: 0 });
      else if (first.scale >= 0.99) break;
    }
    this.following = false;
  }

  /**
   * The selected flight's approach or climb-out: its predicted path's air legs, in the scene's frame
   * round `origin` (its airport), drawn as the diorama draws them and fading out by MAP_PATH_FADE.
   * Null clears it.
   */
  setProcedure(path: Parameters<typeof procedureFeatures>[0], origin: Origin, owner: string | null = null): void {
    this.procedureOf = { path, origin, owner };
    this.drawOrOweProcedure();
  }

  /** Draws the procedure now, or, while the map is hidden, owes it to the reveal (drawOwed). */
  private drawOrOweProcedure(): void {
    if (this.active) this.drawProcedure();
    else this.owed.procedure = true;
  }

  /** The procedure, drawn as the selected flight's path when it belongs to the flight selected on the map, and as a line of its own state's colour otherwise. */
  private drawProcedure(): void {
    // The followed flight draws its own published procedure, as the diorama's selected flight would, but where its camera sees it.
    const p = this.procedureOf && this.journeyProcedure && this.procedureOf.owner === this.journeyHex ? null : this.procedureOf;
    this.procedureData = p ? procedureFeatures(p.path, p.origin, MAP_PATH_FADE, p.owner !== null && p.owner === this.selectedId) : { type: "FeatureCollection", features: [] };
    this.map.getSource<GeoJSONSource>("procedure")?.setData(this.procedureData);
  }

  /** Moves the map to the diorama's view, while the diorama leads. */
  follow(view: OrbitView): void {
    const cam = orbitToMap(view, this.airport, this.lens);
    // Already there, and left there: a jump to the camera it has would repaint the map all the same. The address is
    // still looked after, as the move it would have made did.
    if (this.atFollowed(cam)) {
      this.writeAddress();
      return;
    }
    this.jump({ center: [cam.lng, cam.lat], zoom: cam.zoom, bearing: cam.bearing, pitch: cam.pitch });
    this.followed = { asked: cam, made: this.camera };
  }

  /** Whether the map is at rest where `follow` last put it, asked for this camera. */
  private atFollowed(cam: MapCamera): boolean {
    return !!this.followed && !this.map.isMoving() && sameCamera(cam, this.followed.asked) && sameCamera(this.camera, this.followed.made);
  }

  /** The view buttons, while the map leads: in (factor below 1) or out about the centre, and turning. */
  zoomBy(factor: number): void {
    this.map.easeTo({ zoom: this.map.getZoom() - Math.log2(factor), duration: 300 });
  }

  /** A pinch carried on from the diorama: in (factor below 1) or out about the centre, at once. */
  zoomNow(factor: number): void {
    this.map.jumpTo({ zoom: this.map.getZoom() - Math.log2(factor) });
  }

  turn(deg: number): void {
    this.map.easeTo({ bearing: this.map.getBearing() + deg, duration: 300 });
  }

  /** Flies the map to the diorama's view `view`, as Reset view does from the map. */
  flyTo(view: OrbitView): void {
    const cam = orbitToMap(view, this.airport, this.lens);
    // The anchor's padding rides with the flight: set apart, it would stop it (applyAnchor).
    this.map.flyTo({ center: [cam.lng, cam.lat], zoom: cam.zoom, bearing: cam.bearing, pitch: cam.pitch, padding: this.anchorPadding, duration: 2500 });
  }

  /**
   * Sets off toward another airport, at a height that shows the country on the way, while its diorama
   * loads; the page then brings the map down onto the diorama's framed view (flyTo) once it can. Until
   * that flight ends, or the reader takes the map, the map lands on no other airport (flyingTo).
   */
  flyToward(airport: Airport): void {
    // Set first: with reduced motion the flight is a jump, ended (moveend) within the call.
    this.flying = airport.code;
    this.map.flyTo({ center: [airport.longitude, airport.latitude], zoom: 9, bearing: 0, pitch: 45, padding: this.anchorPadding, duration: 2500 });
  }

  /** Routes the page has learned for the flights at a built airport: drawn as the network at country scale. */
  addRoutes(routes: Record<string, FlightRoute> | undefined): void {
    let added = false;
    for (const [callsign, route] of Object.entries(routes ?? {})) {
      if (this.routes.has(callsign)) continue;
      this.routes.set(callsign, route);
      added = true;
    }
    if (!added) return;
    if (this.active) this.draw();
    else this.owed.arcs = true;
  }

  /** What was learned while the map was hidden (owed). */
  private drawOwed(): void {
    if (this.owed.procedure) this.drawProcedure();
    if (this.owed.arcs) this.draw();
    this.owed.procedure = this.owed.arcs = false;
  }

  /**
   * How much of the diorama is drawn over the map (0 to 1), and how far its buildings have risen. The
   * map's own markers for the airport and its traffic give way as it comes in, so nothing is drawn
   * twice, and the city's buildings rise with the diorama's. At 1 the map is hidden under the diorama
   * and stops reading traffic.
   */
  setReveal(reveal: number, rise = reveal): void {
    const wasActive = this.active;
    this.active = reveal < 1;
    if (this.active && !wasActive) {
      this.drawOwed();
      void this.loadRegion();
      void this.loadCounts();
    }
    if (!this.map.getLayer("aircraft")) return;
    if (revealChanged(this.rise, rise)) {
      this.rise = rise;
      this.map.setPaintProperty("buildings-3d", "fill-extrusion-height", buildingHeight(rise));
      this.map.setPaintProperty("buildings-3d", "fill-extrusion-opacity", rise > 0 ? 0.92 : 0);
    }
    if (!revealChanged(this.reveal, reveal)) return;
    this.reveal = reveal;
    const k = 1 - reveal;
    this.map.setPaintProperty("aircraft", "icon-opacity", aircraftOpacity(k));
    for (const [id, property, value] of labelOpacities(k)) this.map.setPaintProperty(id, property, value);
    this.map.setPaintProperty("airport-labels", "text-opacity", k);
    this.map.setPaintProperty("airport-labels", "icon-opacity", k);
    this.map.setPaintProperty("airports", "circle-opacity", k);
    this.map.setPaintProperty("airports", "circle-stroke-opacity", k);
    this.applyDim();
    // The followed flight gives way to the diorama's own aircraft as it comes in, as the traffic does.
    this.map.setPaintProperty("journey-aircraft", "icon-opacity", k);
    this.map.setPaintProperty("journey-beacon", "circle-opacity", 0.12 * k);
    this.map.setPaintProperty("journey-beacon", "circle-stroke-opacity", 0.55 * k);
    this.map.setPaintProperty("journey-flown", "line-opacity", 0.9 * k);
    this.map.setPaintProperty("journey-left", "line-opacity", 0.55 * k);
    this.map.setPaintProperty("journey-procedure", "line-opacity", 0.95 * k);
    this.map.setPaintProperty("journey-procedure-casing", "line-opacity", 0.7 * k);
  }

  /** The style has been loaded afresh: what setReveal last set on it is not there, so the next call sets it whatever the value. */
  private forgetReveal(): void {
    this.reveal = -1;
    this.rise = -1;
    this.journeyWide = null;
    this.journeyAloft = null;
    this.aloftTheme = null;
  }

  /** Draws the weather radar from this frame (a newer one replaces it in place), or removes the layer when null. */
  setRadar(frame: RadarFrame | null): void {
    if (frame?.tiles === this.radar?.tiles) return;
    this.radar = frame;
    this.applyRadar();
  }

  /** Brings the map's radar layer to what `radar` says; waits for the style when it has not loaded yet (the load then applies it). */
  private applyRadar(): void {
    const { map } = this;
    if (!map.getLayer("aircraft")) return;
    if (!this.radar) {
      if (map.getLayer("radar")) map.removeLayer("radar");
      if (map.getSource("radar")) map.removeSource("radar");
      return;
    }
    const source = map.getSource<RasterTileSource>("radar");
    if (source) source.setTiles([this.radar.tiles]);
    else {
      map.addSource("radar", radarSource(this.radar.tiles));
      map.addLayer(radarLayer(this.theme), "city-lights");
    }
  }

  setTheme(theme: ThemeKey): void {
    if (theme === this.theme) return;
    this.theme = theme;
    // The new style carries the data already drawn, so the diff leaves the markers where they are.
    // The terrain is carried in the new style while a 3D camera is on, so the diff keeps it; the aircraft's layer is added back once it applies.
    const style = mapStyle(theme, { globe: this.globe, radar: this.radar?.tiles, terrain: this.enRoute.in3D });
    style.sources.airports = { type: "geojson", data: airportFeatures(AIRPORTS, this.counts) };
    style.sources.arcs = { type: "geojson", data: routeArcs(this.routes.values()), lineMetrics: true };
    style.sources.journey = { type: "geojson", data: this.journeyData };
    style.sources.procedure = { type: "geojson", data: this.procedureData };
    style.sources.selected = { type: "geojson", data: this.selectionData };
    style.sources.hover = { type: "geojson", data: { type: "FeatureCollection", features: [] } };
    this.map.setStyle(style);
    this.map.once("styledata", () => {
      this.forgetReveal();
      this.flowStep = -1;
      this.applyDim();
      this.enRoute.paint();
      this.enRoute.apply();
    });
  }

  /** The route arcs and the trails stand back from the selected flight (SELECTION_DIM); the trails are also as faded out as the diorama has the map. */
  private applyDim(): void {
    if (!this.map.getLayer("trails-cruise")) return;
    const arc = arcOpacities(this.theme, this.selectedId ? SELECTION_DIM.arcs : 1);
    this.map.setPaintProperty("arcs-glow", "line-opacity", arc.glow);
    this.map.setPaintProperty("arcs", "line-opacity", arc.line);
    this.map.setPaintProperty("arcs-flow", "line-opacity", arc.flow);
    // Until the page says how much of the map shows (reveal is -1), all of it does.
    const shown = this.reveal < 0 ? 1 : 1 - this.reveal;
    for (const kind of ["cruise", "arriving", "departing"]) this.map.setPaintProperty(`trails-${kind}`, "line-opacity", shown * (this.selectedId ? SELECTION_DIM.trails : 1));
  }

  private readonly onShown = () => {
    if (document.visibilityState !== "visible") return;
    // Hidden, the page drew nothing: that time is a pause, not slow frames, and the 3D view's ease does not jump over it.
    this.enRoute.resume();
    void this.loadRegion();
    void this.loadCounts();
  };

  /**
   * The camera the address carries: in an En-route 3D camera the journey's flat shot (journeyCamera), which the
   * map opens on, not its own view past level down the line of sight; otherwise the map's.
   */
  get addressCamera(): MapCamera {
    return this.enRouteBlend > 0 ? this.journeyCamera : this.camera;
  }

  /**
   * My location: the reader's position, in memory only (never written anywhere), shown as a dot with its accuracy
   * ring and Overhead's circle while Overhead is open. From the tap the address's `#map=` stays frozen on the place
   * before it, until an airport, a search pick or a followed flight takes the map away (one-sheet grill, 17).
   */
  private here: (Position & { accuracyM: number }) | null = null;
  private hereRadiusM = 0;
  private hereMarker: Marker | null = null;
  private hereParts: { ring: HTMLElement; circle: HTMLElement; root: HTMLElement } | null = null;
  private frozen = false;
  /** The last position shown, kept in memory after the dot goes: no view over it is ever written to the address. */
  private lastHere: Position | null = null;
  /** A followed flight's camera, set aside while the reader looks at their own area (one-sheet grill, 3). */
  private parkedDriver: ((now: number) => void) | null = null;
  private readonly sizeHere = () => {
    if (!this.here || !this.hereParts) return;
    const metresPerPx = (40_075_016.686 * Math.cos((this.here.latitude * Math.PI) / 180)) / (512 * 2 ** this.map.getZoom());
    const px = (m: number) => `${Math.max(0, Math.min(8000, (2 * m) / metresPerPx))}px`;
    this.hereParts.ring.style.width = this.hereParts.ring.style.height = px(this.here.accuracyM);
    this.hereParts.circle.style.width = this.hereParts.circle.style.height = px(this.hereRadiusM);
  };

  /** Shows (or, with null, takes away) the reader's position on the map, with Overhead's circle around it. */
  setHere(here: (Position & { accuracyM: number }) | null, radiusM = 0, look: "fix" | "rough" | "lost" = "fix"): void {
    this.here = here;
    if (here) this.lastHere = { latitude: here.latitude, longitude: here.longitude };
    this.hereRadiusM = radiusM;
    if (!here) {
      if (!this.hereMarker) return;
      this.hereMarker.remove();
      this.hereMarker = null;
      this.hereParts = null;
      this.map.off("zoom", this.sizeHere);
      return;
    }
    if (!this.hereMarker) {
      const root = document.createElement("div");
      root.className = "here-dot";
      root.dataset.hereDot = "";
      root.setAttribute("aria-hidden", "true");
      const circle = document.createElement("div");
      circle.className = "here-circle";
      const ring = document.createElement("div");
      ring.className = "here-ring";
      const core = document.createElement("div");
      core.className = "here-core";
      root.append(circle, ring, core);
      this.hereParts = { ring, circle, root };
      this.hereMarker = new Marker({ element: root }).setLngLat([here.longitude, here.latitude]).addTo(this.map);
      this.map.on("zoom", this.sizeHere);
      this.feedNow();
    } else this.hereMarker.setLngLat([here.longitude, here.latitude]);
    this.hereParts!.root.dataset.look = look;
    this.sizeHere();
  }

  /** Reads the feed again now (the cells Overhead's circle needs changed), rather than at the next poll. */
  private feedNow(): void {
    void this.loadRegion();
  }

  /** Freezes the address's `#map=` on the place it holds now (from the My location tap), or lets it follow the map again. */
  freezeAddress(on: boolean): void {
    this.frozen = on;
    if (on) {
      window.clearTimeout(this.addressTimer);
      this.addressTimer = 0;
    } else this.writeAddress();
  }

  /** Whether the address is frozen on the place before My location. */
  get addressFrozen(): boolean {
    return this.frozen;
  }

  /** Flies the map to the reader's position, low enough to read the traffic around it; a cut under reduced motion. */
  flyToHere(): void {
    if (!this.here) return;
    this.select(null);
    const to = { center: [this.here.longitude, this.here.latitude] as [number, number], zoom: FOUND_ZOOM, bearing: 0, pitch: 0 };
    if (reducedMotion()) this.map.jumpTo(to);
    else this.map.flyTo({ ...to, duration: 2000 });
  }

  /** Frames an aircraft picked from Overhead with the reader's dot still in view. */
  frameWithHere(at: Position): void {
    if (!this.here) return;
    const west = Math.min(at.longitude, this.here.longitude);
    const east = Math.max(at.longitude, this.here.longitude);
    const south = Math.min(at.latitude, this.here.latitude);
    const north = Math.max(at.latitude, this.here.latitude);
    const band = this.frameBand?.();
    const rect = this.map.getContainer().getBoundingClientRect();
    const padding = band ? { top: band.top - rect.top + 48, bottom: rect.bottom - band.bottom + 48, left: band.left - rect.left + 48, right: rect.right - band.right + 48 } : 64;
    this.map.fitBounds(
      [
        [west, south],
        [east, north],
      ],
      { padding, maxZoom: FOUND_ZOOM + 1, bearing: 0, pitch: 0, duration: reducedMotion() ? 0 : 1200 },
    );
  }

  /** Whether the reader's position is on screen. */
  hereInView(): boolean {
    return !!this.here && this.map.getBounds().contains([this.here.longitude, this.here.latitude]);
  }

  /** Sets a followed flight's camera aside (the reader looks at their own area), or gives it back ("Back to" the flight). */
  parkDriver(park: boolean): void {
    if (park && this.driver) {
      this.parkedDriver = this.driver;
      this.driver = null;
      // Only the driver draws the journey's mark and lines: set aside, the flight is drawn with the traffic, moving, until it is given back.
      this.setJourney(null, null);
    } else if (!park && this.parkedDriver) {
      this.driver = this.parkedDriver;
      this.parkedDriver = null;
    }
  }

  /** Whether a followed flight's camera is set aside. */
  get driverParked(): boolean {
    return this.parkedDriver !== null;
  }

  /** The aircraft as the map draws them now (PLAYBACK_DELAY behind the feed), where they are (degrees), and whether the filters show each, for the Overhead list. */
  aircraftNow(): (TrackedAircraft & Position & { shown: boolean })[] {
    const filtering = filtersActive(this.filters);
    return this.traffic.at(this.trafficTime()).map((a) => {
      const [latitude, longitude] = toGeo(MAP_ORIGIN, a.x, a.y);
      const kind = filtering ? skyKind({ latitude, longitude, altitudeFt: a.altitudeFt, onGround: a.onGround, verticalRateFpm: a.verticalRateFpm, headingDeg: a.headingDeg }, AIRPORTS) : "cruise";
      return { ...a, latitude, longitude, shown: !filtering || matches(this.filters, skySubject(a, kind, this.routeOf(a.callsign))) };
    });
  }

  /** Writes addressCamera into the address's `#map=`, at most every ADDRESS_MS (a journey moves the map every frame, and the browser throttles an address written faster); never while frozen. */
  private writeAddress(): void {
    if (this.addressTimer || this.frozen) return;
    this.addressTimer = window.setTimeout(() => {
      this.addressTimer = 0;
      // Frozen while the write waited (the My location tap): the place before it stays. Nor is a view over the
      // reader's area ever written, frozen or not (a Follow or a pick lifts the freeze before the map has left it).
      if (this.frozen) return;
      const cam = this.addressCamera;
      if (!writableView({ latitude: cam.lat, longitude: cam.lng }, this.lastHere)) return;
      const { hash, pathname, search } = window.location;
      const next = withMapHash(hash, cam);
      if (next !== hash) pageAddress().write(`${pathname}${search}${next}`);
    }, ADDRESS_MS);
  }

  /** A hand-edited or linked `#map=`: the map goes there, except under an En-route 3D camera, which places the map itself every frame. */
  private readonly onHashChange = () => {
    if (this.enRouteBlend > 0) return;
    const cam = mapHashCamera(window.location.hash);
    if (cam) this.map.jumpTo({ center: [cam.lng, cam.lat], zoom: cam.zoom, bearing: cam.bearing, pitch: cam.pitch });
  };

  dispose(): void {
    this.setHere(null);
    this.enRoute.dispose();
    window.clearTimeout(this.addressTimer);
    window.removeEventListener("hashchange", this.onHashChange);
    document.removeEventListener("visibilitychange", this.onShown);
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.settle);
    for (const t of this.timers) window.clearInterval(t);
    this.map.remove();
  }

  /** Tells once the map has loaded what it opens on and drawn it. */
  onceIdle(then: () => void): void {
    void this.map.once("idle", then);
  }

  /** The live layers: the sky moved on, each airport's ripple, the routes' flow. A few times a second, not every frame. */
  private readonly tick = (now: number) => {
    this.frame = requestAnimationFrame(this.tick);
    this.frames++;
    // The screen's own ratio can change under the page (zoomed, or its window moved to another screen), and the map's is set (drawnPixelRatio), so it does not follow by itself; the graphics tier's cap on it can change too.
    const ratio = drawnPixelRatio(window.devicePixelRatio, this.pixelCap());
    if (ratio !== this.map.getPixelRatio()) this.map.setPixelRatio(ratio);
    if (this.frames - this.pageDrove > PAGE_FRAMES) this.drive(now);
    if (!this.active || now - this.lastFrame < FRAME_MS || !this.map.getLayer("aircraft")) return;
    this.lastFrame = now;
    const beat = (now % BEAT_MS) / BEAT_MS;
    // As much of the map as the diorama leaves in view (reveal is -1 until the page first says).
    const pulse = ripple(beat, 1 - this.reveal);
    this.map.setPaintProperty("airport-pulse", "circle-radius", pulse.radius);
    this.map.setPaintProperty("airport-pulse", "circle-stroke-opacity", pulse.opacity);
    const step = Math.floor(now / FLOW_STEP_MS) % FLOW_DASHES.length;
    if (step !== this.flowStep) {
      this.flowStep = step;
      this.map.setPaintProperty("arcs-flow", "line-dasharray", FLOW_DASHES[step]);
    }
    const zoom = this.map.getZoom();
    const showSky = zoom >= REGION_ZOOM;
    const labelled = zoom >= LABEL_ZOOM.callsigns && !this.enRoute.in3D;
    if (!showSky) {
      this.inView = null;
      this.viewSubjects = [];
    }
    if (showSky || this.skyDrawn) {
      const tracked = showSky ? this.traffic.at(this.trafficTime()).filter((a) => a.id !== this.journeyHex) : [];
      const step = Math.min(1, (now - this.lastSkyAt) / GHOST_MS);
      this.lastSkyAt = now;
      const filtering = filtersActive(this.filters);
      const { aircraft, trails } = skyFeatures(tracked, MAP_ORIGIN, AIRPORTS, TRAIL_SECONDS, (a, kind) => this.ghosts.track(a.id, filtering && !matches(this.filters, skySubject(a, kind, this.routeOf(a.callsign))), step), labelled ? (a) => this.labels.of(a, now / 1000) : undefined);
      this.ghosts.sweep();
      this.drawn = aircraft.features;
      if (showSky) this.followSelection(tracked, aircraft, labelled);
      const followed = labelled ? this.journeyFlight : null;
      this.journeyLabel = followed && this.subjectLabel(followed.label, followed.at, "journey");
      this.drawHover();
      this.map.getSource<GeoJSONSource>("aircraft")?.setData(aircraft);
      this.map.getSource<GeoJSONSource>("trails")?.setData(trails);
      this.skyDrawn = showSky;
      if (showSky) {
        const bounds = this.viewBounds();
        // The followed flight is drawn apart from the traffic, and counts as in view as well: always, while a 3D
        // camera has it (the subject of the view, which the journey's flat shot frames anyway).
        const followed = this.journeyData.features.filter((f) => f.properties?.part === "aircraft") as SkyFeatures["aircraft"]["features"];
        const counted = this.enRoute.in3D ? countInView(aircraft, bounds, followed) : countInView({ type: "FeatureCollection", features: [...aircraft.features, ...followed] }, bounds);
        this.inView = this.traffic.size || followed.length ? counted : null;
        this.viewSubjects = subjectsInView(tracked, aircraft, bounds, (c) => this.routeOf(c));
        this.viewMilitary = militaryInView(tracked, aircraft, bounds);
      }
    }
  };

  /**
   * Every camera update passes through here: kept inside the world's floor (never scrolled out until the
   * globe is a speck, nor centred on a pole), then guided toward the airport's framed view in the band.
   */
  private guideUpdate(update: { center: LngLat; zoom: number; pitch: number; bearing: number }) {
    const container = this.container;
    // The lens is the map's own once it exists (it is asked for updates while it is being made).
    const asked = { lng: update.center.lng, lat: update.center.lat, zoom: update.zoom, bearing: update.bearing, pitch: update.pitch };
    // A camera with a NaN or infinite part never reaches the map, nor the address the map writes it to.
    if (!finiteCamera(asked)) {
      if (!this.map) return { center: new LngLat(START.center[0], START.center[1]), zoom: START.zoom, pitch: 0, bearing: 0 };
      return { center: this.map.getCenter(), zoom: this.map.getZoom(), pitch: this.map.getPitch(), bearing: this.map.getBearing() };
    }
    const floored = worldFloor(asked, { width: container.clientWidth, height: container.clientHeight, fovDeg: this.map?.getVerticalFieldOfView() ?? this.lens.fovDeg }, this.globe);
    const next = floored === asked ? update : { ...update, center: new LngLat(floored.lng, floored.lat), zoom: floored.zoom };
    if (!this.guideTo || this.following) return next;
    const want = mapToOrbit({ lng: next.center.lng, lat: next.center.lat, zoom: next.zoom, bearing: next.bearing, pitch: next.pitch }, this.airport, this.lens);
    const guided = this.guidance.step(this.view, want, this.guideTo.home, this.guideTo.band);
    if (guided === want) return next;
    const cam = orbitToMap(guided, this.airport, this.lens);
    return { center: new LngLat(cam.lng, cam.lat), zoom: cam.zoom, bearing: cam.bearing, pitch: cam.pitch };
  }

  /**
   * Each frame the map is up: adds to the aircraft's tracks every TRACK_STEP_S, and draws the selected
   * flight (its path, and the card's figures) while the other traffic is dimmed. The aircraft drawn are in
   * the tracked ones' order.
   */
  private followSelection(tracked: readonly TrackedAircraft[], aircraft: SkyFeatures["aircraft"], labelled: boolean): void {
    // The page's own clock, which only runs forward: the feed's changes hands when the first read comes in.
    const now = Date.now() / 1000;
    if (now - this.lastTrack >= TRACK_STEP_S) {
      this.lastTrack = now;
      tracked.forEach((a, i) => {
        if (!a.onGround) this.history.record(a.id, now, ...aircraft.features[i].geometry.coordinates);
      });
      this.history.sweep(now);
      this.labels.sweep(new Set(tracked.map((a) => a.id)));
    }
    if (this.wanted && !this.selectedId) {
      const { flight, link } = this.wanted;
      const i = tracked.findIndex((a) => isFlight(a, flight));
      if (i >= 0) {
        this.select(tracked[i].id);
        if (link) this.linked = tracked[i].id;
      } else if (Date.now() > this.wanted.until) this.wanted = null;
    }
    if (!this.selectedId) return;
    let found = -1;
    aircraft.features.forEach((f, i) => {
      if (f.properties.id === this.selectedId) {
        found = i;
        // Labelled by the selection instead, which always shows.
        delete f.properties.label;
      } else f.properties.fade *= SELECTION_DIM.aircraft;
    });
    if (found < 0) {
      // Gone from the feed: the card keeps its last figures and says so, and the ring and path stay where they were, faded.
      const last = this.lastFlight;
      if (last) {
        // On the feed's clock, the one the time bar reads, so "last seen" and the bar agree (the fixture's included).
        const lost = markLost(last, this.trafficTime() * 1000);
        if (lost !== last) {
          this.selectionData = { ...this.selectionData, features: this.selectionData.features.map((f) => (f.properties?.part === "aircraft" ? { ...f, properties: { ...f.properties, lost: true } } : f)) };
          this.map.getSource<GeoJSONSource>("selected")?.setData(this.selectionData);
          this.setSelection(lost);
        }
      }
      return;
    }
    const a = tracked[found];
    const at = aircraft.features[found].geometry.coordinates;
    const route = this.routeOf(a.callsign);
    const path = selectedPath(this.history.track(a.id), at, route);
    this.selectionData = selectionFeatures(path, at, a.headingDeg, a.altitudeFt, false, labelled ? this.subjectLabel(a, at, "selected") : null);
    this.map.getSource<GeoJSONSource>("selected")?.setData(this.selectionData);
    this.setSelection({
      id: a.id,
      callsign: a.callsign,
      typeCode: a.typeCode,
      altitudeFt: Math.round(a.altitudeFt / 100) * 100,
      onGround: a.onGround,
      speedKt: a.groundSpeedKt === null ? null : Math.round(a.groundSpeedKt),
      headingDeg: a.headingKnown ? Math.round(a.headingDeg) % 360 : null,
      verticalRateFpm: a.verticalRateFpm === null ? null : Math.round(a.verticalRateFpm / 100) * 100,
      route,
      estimated: isEstimated(path),
      lostAt: null,
    });
    this.keepClearOfCard(at);
  }

  /**
   * Eases the map so the selected aircraft stands in the free area, clear of the flight card, when it
   * has been selected or has flown under the card. Not once the reader has moved the map themselves, nor
   * while a journey steers it, nor while it is already moving.
   */
  private keepClearOfCard(at: [number, number]): void {
    const rect = this.cardRect?.();
    const now = performance.now();
    if (!rect || this.userMoved || this.driver || this.map.isMoving() || now - this.lastEase < EASE_EVERY_MS) return;
    const box = this.container.getBoundingClientRect();
    const p = this.map.project(at);
    const [dx, dy] = shiftClearOfCard(p, { width: box.width, height: box.height }, { left: rect.left - box.left, right: rect.right - box.left, top: rect.top - box.top, bottom: rect.bottom - box.top });
    if (Math.hypot(dx, dy) < 4) return;
    this.lastEase = now;
    // The camera moves the way the aircraft is to go the other way round.
    this.map.panBy([-dx, -dy], { duration: 600 });
  }

  /**
   * The label of the selected or the followed flight, drawn at `at`, on the side of it that covers no other
   * aircraft where there is one (clearSide): it always shows, over whatever is there.
   */
  private subjectLabel(a: Labelled, at: [number, number], subject: "selected" | "journey"): SubjectLabel {
    const label = aircraftLabel(a);
    const here = this.map.project(at);
    // Only the aircraft near it are projected: within its reach of ground, in degrees of longitude.
    const reach = (labelReach(label) * 360) / (TILE * 2 ** this.map.getZoom());
    const near = this.drawn
      .filter((f) => f.properties.id !== a.id && !f.properties.muted && Math.abs(f.geometry.coordinates[0] - at[0]) < reach && Math.abs(f.geometry.coordinates[1] - at[1]) < reach)
      .map((f) => {
        const p = this.map.project(f.geometry.coordinates);
        return { x: p.x - here.x, y: p.y - here.y };
      });
    const side = clearSide(label, near, this.sides[subject]);
    this.sides[subject] = side;
    return { ...label, side };
  }

  private setSelection(flight: MapFlight | null): void {
    const json = JSON.stringify(flight);
    if (json === this.selectionJson) return;
    this.selectionJson = json;
    this.lastFlight = flight;
    this.onSelection?.(flight);
  }

  private draw(): void {
    if (!this.map.getLayer("aircraft")) return;
    this.map.getSource<GeoJSONSource>("airports")?.setData(airportFeatures(AIRPORTS, this.counts));
    this.map.getSource<GeoJSONSource>("arcs")?.setData(routeArcs(this.routes.values()));
  }

  /** The recorded regions, parsed once: the fixture's sky and counts. */
  private async recordedRegions(): Promise<RegionSnapshot[]> {
    if (!this.recorded) {
      this.recorded = await Promise.all(RECORDED_REGIONS.map(async ({ cell, load }) => parseRegion((await load()).default, cell)));
    }
    return this.recorded;
  }

  private async loadRecordedRoutes(): Promise<void> {
    if (!this.fixture) return;
    for (const load of RECORDED_ROUTES) this.addRoutes((await load()).default as Record<string, FlightRoute>);
  }

  private async loadCounts(): Promise<void> {
    if (!this.active) return;
    if (this.fixture) {
      const regions = await this.recordedRegions();
      // The airports whose cell was recorded are counted from it, ATL from its own recording (as the
      // diorama counts it, so the marker and the diorama agree); the rest have no count to show.
      const [{ default: raw }, { parseTraffic }] = await Promise.all([import("../__fixtures__/adsblol_atl.json"), import("../traffic")]);
      const atl = AIRPORTS.find((a) => a.code === "atl")!;
      const counts: Counts = {};
      for (const region of regions) {
        const inCell = AIRPORTS.filter((a) => a.code !== "atl" && cellOf(a).latitude === region.cell.latitude && cellOf(a).longitude === region.cell.longitude);
        Object.assign(counts, countsNear(inCell, region.aircraft));
      }
      this.counts = { ...counts, ...countsNear([atl], parseTraffic(raw, atl).aircraft) };
    } else {
      try {
        const res = await fetch("/api/counts");
        // Zoomed out, the counts are the live read the map shows: a 502 (nothing to serve) turns its dot red.
        if (this.feedHeld) {
          if (res.ok) recordFeedAnswer({}, Date.now(), "map");
          else recordFeedFailure(res.status, "map");
        }
        if (!res.ok) return;
        const body = (await res.json()) as { counts?: Counts };
        if (body.counts && typeof body.counts === "object") this.counts = body.counts;
      } catch {
        // The last counts stand until the next read.
        return;
      }
    }
    this.draw();
  }

  private async loadRegion(): Promise<void> {
    if (!this.active || !this.map.getLayer("aircraft")) return;
    if (this.fixture) {
      // The recorded cells as one moment, flown on from when the page opened.
      if (this.traffic.size === 0) {
        const snapshot = mergeRegions(await this.recordedRegions(), MAP_ORIGIN, { rebase: true });
        const opened = Date.now() / 1000;
        // Drawn from the recorded moment itself, the playback delay behind a clock that starts there.
        this.trafficTime = () => snapshot.time + PLAYBACK_DELAY + (Date.now() / 1000 - opened);
        this.traffic.add(snapshot);
      }
      return;
    }
    const { sharedSky, traffic } = this;
    if (!sharedSky) return;
    const request = ++this.regionRequest;
    let cells = this.map.getZoom() >= REGION_ZOOM ? cellsCovering(this.visibleBounds()) : [];
    if (cells.length > MAX_CELLS) cells = [];
    // Overhead's circle, at its widest: its cells are read even where the view does not show them (only cell centres
    // are sent). A 50 mile circle spans under one cell, so it adds four cells at most to the view's.
    if (this.here) {
      for (const c of cellsCovering(circleBounds(this.here, WIDEST_MI))) if (!cells.some((d) => d.latitude === c.latitude && d.longitude === c.longitude)) cells.push(c);
    }
    this.holdFeed(!cells.length);
    if (!cells.length) return;
    const reads: Read[] = [];
    const answers = await Promise.all(
      cells.map(async (c) => {
        try {
          const res = await fetch(regionPath(c));
          if (!res.ok) {
            reads.push({ ok: false, status: res.status });
            return null;
          }
          const body = (await res.json()) as RegionSnapshot & { stale?: unknown; ageS?: unknown };
          reads.push({ ok: true, stale: body.stale === true, ageS: typeof body.ageS === "number" ? body.ageS : undefined });
          return body;
        } catch {
          reads.push({ ok: false, status: null });
          return null;
        }
      }),
    );
    // A slower answer to an older view never overwrites a newer one.
    if (request !== this.regionRequest) return;
    // The map's LIVE dot: as old as the stalest cell drawn, or offline when the server had nothing to serve.
    const round = summariseReads(reads);
    if (round && "answer" in round) recordFeedAnswer(round.answer, Date.now(), "map");
    else if (round) recordFeedFailure(round.failure, "map");
    const read = answers.filter((a): a is RegionSnapshot => a !== null && typeof a.time === "number");
    if (!read.length) return;
    const snapshot = mergeRegions(read, MAP_ORIGIN);
    // The page's feed clock follows these answers too, and the fixes join the airport feed's and the journey's in the one tracker.
    sharedSky.heard(snapshot.time);
    traffic.add(snapshot);
  }

  /**
   * The page's shared sky (live only; the fixture draws its own recorded moment): the map's region reads go
   * into its World map feed, and the map draws its aircraft from that feed at the frame's one moment, as the
   * diorama and the journey draw from theirs.
   */
  setSky(sky: SharedSky): void {
    if (this.fixture || this.sharedSky === sky) return;
    this.sharedSky = sky;
    this.traffic = sky.worldMap(MAP_ORIGIN);
    this.trafficTime = sky.time;
    void this.loadRegion();
  }

  /** Holds the map's LIVE dot current while no aircraft are read (zoomed out), or lets it age from the region reads. Never for a fixture, whose dot the page sets. */
  private holdFeed(held: boolean): void {
    if (this.fixture || held === this.feedHeld) return;
    this.feedHeld = held;
    startFeed(Date.now(), held ? { hold: true } : {}, "map");
  }

  /**
   * The ground in view, kept to a few degrees round the centre: tilted toward the horizon the map's
   * bounds run hundreds of kilometres off, where nothing would be legible anyway. In a 3D camera the journey's
   * flat shot round its own centre (viewBounds), as on Map.
   */
  private visibleBounds() {
    const b = this.viewBounds();
    const c = this.flatShot ?? this.map.getCenter();
    const reach = 6;
    return {
      west: Math.max(b.west, c.lng - reach),
      east: Math.min(b.east, c.lng + reach),
      south: Math.max(b.south, c.lat - reach),
      north: Math.min(b.north, c.lat + reach),
    };
  }
}
