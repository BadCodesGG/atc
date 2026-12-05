// The home page's crawlable copy: the About, How it works and FAQ the airport's Sheet shows, the FAQPage JSON-LD and
// llms-full.txt all read from here, so the three can never say different things. Every claim is backed by the code;
// the comment on each names where, and src/app/home-seo.test.tsx holds the figures to it.
import { AIRPORTS } from "./airports";
import { EN_ROUTE_OFFERED } from "./globe/en-route";
import { CELL_DEG } from "./region";
import { TIMELAPSE_RATE } from "./replay";
import { EMERGENCY_SQUAWKS } from "./squawk";
import { PLAYBACK_DELAY } from "./tracker";

const AIRPORT_COUNT = `${AIRPORTS.length} US airports`;
/** "7700, 7600 or 7500". */
const SQUAWKS = EMERGENCY_SQUAWKS.join(", ").replace(/, (\d+)$/, " or $1");

export const ABOUT: string[] = [
  // AIRPORTS (src/lib/airports.ts); the layouts are src/data/airports/, built from OpenStreetMap by scripts/airports.mjs.
  `ATC shows every aircraft at ${AIRPORT_COUNT} live, from a world map down to the gate. Each airport's real ` +
    "runways, taxiways, aprons and terminals, taken from OpenStreetMap, are drawn as a 3D diorama under a map that " +
    "flies down into it, and the traffic moves on that model as it happens: parked at the gate, pushing back, " +
    "taxiing, holding, climbing out and on approach.",
  // src/lib/upstream.ts (adsb.lol, then adsb.fi), routes.ts (adsbdb), metar.ts (aviationweather.gov), faa-status.ts
  // (nasstatus.faa.gov); PLAYBACK_DELAY in src/lib/tracker.ts; src/lib/sun.ts for the light.
  "The aircraft come from the open ADS-B feed at adsb.lol, with adsb.fi as a fallback, and are drawn about " +
    `${PLAYBACK_DELAY} seconds behind live so they move smoothly between reports. Routes come from adsbdb.com, the ` +
    "weather from each airport's METAR at aviationweather.gov, and ground stops and delay programs from the FAA's " +
    "airport status feed. The light on the model follows the sun's real position at that airport.",
  // No database: the API routes under src/app/api read the feeds on request; the replay is in-page (src/lib/replay.ts).
  "The app keeps no database and needs nothing installed: it runs in the browser, and every live figure is read from " +
    "those public feeds when the page asks for it.",
];

export const HOW_IT_WORKS: { title: string; body: string }[] = [
  {
    title: "Fly in",
    // The World map's airport counts (src/app/api/counts) and the Handover (src/lib/globe/handover.ts);
    // ?airport= in src/lib/airport-url.ts.
    body:
      "Start on the world map, where each airport shows how many aircraft it has right now, and zoom into one. The " +
      "map tilts and the airport rises out of it. Pick another from the airport list, or open one by address, " +
      "such as ?airport=dfw.",
  },
  {
    title: "Pick a flight",
    // The flight card (src/components/cards.tsx), photo from src/lib/aircraft-photo.ts; predicted-path.ts and
    // procedure-path.ts for the taxi route and the FAA procedure.
    body:
      "Click an aircraft for its card: callsign, type, route, altitude, speed and state, with a photo from " +
      "Planespotters where there is one. The card draws the predicted taxi route and the FAA approach or departure " +
      "published for the runway in use.",
  },
  {
    title: "Follow it gate to gate",
    // The Journey (src/lib/journey.ts); EN_ROUTE_OFFERED and enRouteShortcut in src/lib/globe/en-route.ts.
    body:
      "Follow a flight and the camera carries it out of its origin's diorama, across the map and into its " +
      `destination's. On the way you can ride along in ${EN_ROUTE_OFFERED.length} cameras: Map, Chase, Cockpit, ` +
      "Side and Top, picked on the Journey card or with the keys 1 to 5.",
  },
  {
    title: "Read the airport",
    // Movements, Pulse and Board (src/components/chrome.tsx ColumnPanel), runways in use, src/lib/faa-status.ts,
    // src/lib/metar.ts; the search in src/lib/search.ts; the filters in src/lib/filters.ts.
    body:
      "The Sheet lists departures and arrivals as the feed sees them, the runways in use, any FAA " +
      "ground stop or delay, and the wind. Search by flight, airline, registration or gate, and filter the traffic " +
      "by airline, aircraft type, altitude, speed and ground state.",
  },
];

export type FaqItem = { question: string; answer: string };

export const FAQ: FaqItem[] = [
  {
    question: "Where does the flight data come from?",
    // src/lib/upstream.ts, routes.ts, metar.ts, faa-status.ts; PLAYBACK_DELAY in src/lib/tracker.ts.
    answer:
      "Aircraft positions come from adsb.lol, a community ADS-B network, with adsb.fi used when adsb.lol cannot " +
      "answer. Routes come from adsbdb.com, weather from aviationweather.gov and ground stops from the FAA. What " +
      `you see is about ${PLAYBACK_DELAY} seconds behind live.`,
  },
  {
    question: "Which airports does ATC cover?",
    // AIRPORTS in src/lib/airports.ts; the map's region feed (src/lib/region-feed.ts) draws aircraft anywhere.
    answer:
      `${AIRPORT_COUNT} have a 3D model, built from OpenStreetMap, with their approach and departure procedures ` +
      "from the FAA. The world map between them shows the aircraft in view wherever you move it.",
  },
  {
    question: "Can I rewind what happened?",
    // ReplayRate and TIMELAPSE_RATE in src/lib/replay.ts; the history is kept in the page only.
    answer:
      `Yes. Replay rewinds what the page has seen since you opened it, at 10x or ${TIMELAPSE_RATE}x, or plays it as a ` +
      "time-lapse of light trails. Nothing is stored on a server, so the replay starts when you open the page.",
  },
  {
    question: "What do the alerts tell me?",
    // src/lib/alerts.ts and the alerts note in src/lib/notify.ts; EMERGENCY_SQUAWKS in src/lib/squawk.ts.
    answer:
      "If you turn them on, the browser notifies you when a flight you follow pushes back, takes off or lands, when " +
      `an aircraft in view squawks ${SQUAWKS}, or when a military aircraft enters the area. Alerts only arrive ` +
      "while the page is open.",
  },
  {
    question: "Does ATC keep anything about me?",
    // docs/adr/0003-my-location-stays-on-the-page.md and CELL_DEG in src/lib/region.ts; localStorage keys
    // atc-graphics (src/lib/graphics.ts) and atc-alerts (src/lib/notify.ts); the view in the address
    // (src/lib/page-address.ts).
    answer:
      "Only in your browser: your graphics choice and whether alerts are on. My location is used on the page while " +
      "Overhead is open: it is never written to the address, a share link or storage, and the app asks its own " +
      `server only for a region about ${CELL_DEG} degrees across. The address carries the view (the map's place, ` +
      "airport, flight, camera, theme and filters), so a copied link opens on the same view.",
  },
  {
    question: "Can I change how it looks?",
    // THEMES in src/lib/scene/theme.ts; CameraMode in src/lib/scene/cameras.ts; graphics tiers in src/lib/graphics.ts.
    answer:
      "Pick one of three themes, light, dark and satellite (a toy diorama, night ops, or daylight over aerial " +
      "imagery), and orbit, tower, drone or approach cameras at the airport. A Graphics choice of Low, Medium, High " +
      "or Auto suits the device, and a RainViewer radar layer shows rain and storms on the map.",
  },
];
