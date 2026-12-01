import { isVehicle, vehicleKind } from "../aircraft-state";
import { typeName } from "../flight-names";
import { formatAltitude } from "../journey-view";
import type { TrackedAircraft } from "../tracker";

/** What the World map writes beside an aircraft: who it is, and on a second line closer in what it is and how high. */
export interface AircraftLabel {
  label: string;
  detail: string;
}

export type Labelled = Pick<TrackedAircraft, "id" | "callsign" | "registration" | "typeCode" | "onGround" | "altitudeFt"> & { category?: string | null };

/** The label in the flight card's own words and units. */
export function aircraftLabel(a: Labelled): AircraftLabel {
  return {
    label: a.callsign ?? a.registration ?? a.id.toUpperCase(),
    detail: isVehicle(a) ? vehicleKind(a) : [typeName(a.typeCode), formatAltitude(a)].filter(Boolean).join(" · "),
  };
}

/**
 * A label's height is written again no sooner than this after the last, seconds. MapLibre knows a label from one
 * frame to the next by its text: a new text is a new label, hidden until the map next places its labels (up to
 * 0.3 s), so a climb written every 100 ft would blink.
 */
export const DETAIL_HOLD_S = 10;

interface Kept {
  callsign: string | null;
  registration: string | null | undefined;
  typeCode: string | null;
  category: string | null | undefined;
  onGround: boolean;
  /** The height it says, as rounded for it. */
  hundreds: number;
  written: number;
  out: AircraftLabel;
}

/** The aircraft's labels, each written once and kept until what it says changes. */
export class AircraftLabels {
  private readonly kept = new Map<string, Kept>();

  get size(): number {
    return this.kept.size;
  }

  /** The aircraft's label at `now`, seconds on a clock that only runs forward. */
  of(a: Labelled, now: number): AircraftLabel {
    const hundreds = Math.round(a.altitudeFt / 100);
    const k = this.kept.get(a.id);
    const same = k && k.callsign === a.callsign && k.registration === a.registration && k.typeCode === a.typeCode && k.category === a.category && k.onGround === a.onGround;
    if (same && (k.hundreds === hundreds || now - k.written < DETAIL_HOLD_S)) return k.out;
    const out = aircraftLabel(a);
    this.kept.set(a.id, { callsign: a.callsign, registration: a.registration, typeCode: a.typeCode, category: a.category, onGround: a.onGround, hundreds, written: now, out });
    return out;
  }

  /** Forgets every aircraft not in `ids`. */
  sweep(ids: ReadonlySet<string>): void {
    for (const id of this.kept.keys()) if (!ids.has(id)) this.kept.delete(id);
  }
}

/** The selected or followed flight's label: from its aircraft's middle to its near edge, CSS pixels, clear of the ring round it. */
export const SUBJECT_OFFSET_PX = 24;
/** A label's text: its size, and the share of it the second line has, so neither is under 10 px. */
export const NAME_PX = 12;
export const DETAIL_SCALE = 0.9;
/** About the width of a character, and the height of a line, of text NAME_PX high. */
const CHAR_PX = 7;
const LINE_PX = 15;
/** An aircraft's glyph reaches this far from its middle. */
const GLYPH_REACH_PX = 9;

/** How far from its aircraft a label could reach: no aircraft farther off is under it. */
export const SUBJECT_REACH_PX = 240;

export type Side = "right" | "left" | "below" | "above";
/** The selected or followed flight's label, and the side of it the label stands on. */
export type SubjectLabel = AircraftLabel & { side: Side };
const SIDES: readonly Side[] = ["right", "left", "below", "above"];

/**
 * The side of the aircraft its always-drawn label stands on: the first that covers no other aircraft, or with none
 * such the one that covers fewest. `others` are the aircraft near it, CSS pixels from its middle (x right, y down).
 * `now` is the side it is on, kept while it is clear.
 */
export function clearSide({ label, detail }: AircraftLabel, others: readonly { x: number; y: number }[], now: Side | null): Side {
  const width = Math.max(label.length, detail.length * DETAIL_SCALE) * CHAR_PX;
  const height = 2 * LINE_PX;
  const covers = (side: Side) => {
    const across = side === "right" ? SUBJECT_OFFSET_PX + width / 2 : side === "left" ? -SUBJECT_OFFSET_PX - width / 2 : 0;
    const down = side === "below" ? SUBJECT_OFFSET_PX + height / 2 : side === "above" ? -SUBJECT_OFFSET_PX - height / 2 : 0;
    return others.filter((o) => Math.abs(o.x - across) < width / 2 + GLYPH_REACH_PX && Math.abs(o.y - down) < height / 2 + GLYPH_REACH_PX).length;
  };
  let best: Side = now ?? "right";
  let fewest = covers(best);
  for (const side of SIDES) {
    if (fewest === 0) break;
    const n = covers(side);
    if (n < fewest) [best, fewest] = [side, n];
  }
  return best;
}
