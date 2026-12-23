/** Whose time a clock shows: the reader's own (the world map) or the airport's (a Diorama). */
export type ClockOwner = "reader" | "airport";

/** What the TimeBar's clock reads: "14:02", its zone "EDT", and its title saying whose time that is. */
export interface ClockFace {
  time: string;
  zone: string;
  title: string;
}

/** The reader's own clock: the time now, to the minute, and the device's zone. */
export interface ReaderClock {
  nowMs: number;
  timeZone: string;
}

/** The clock before there is a time to show. */
export const NO_CLOCK: ClockFace = { time: "--:--", zone: "", title: "" };

const formats = new Map<string, Intl.DateTimeFormat>();

/**
 * "14:02" in a time zone, one formatter per zone. The hour cycle is named rather than left to hour12,
 * so the hour after midnight reads 00 and never 24.
 */
export function clockFormat(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
    formats.set(timeZone, format);
  }
  return format;
}

const zoneFormats = new Map<string, Intl.DateTimeFormat>();

/** An offset of nothing, as some browsers name Greenwich time ("GMT+0" for London in winter, Chrome 159). */
const NO_OFFSET = /^GMT[+-]0+(:00)?$/;

/** The time zone's short name at a moment, "EDT", "MST" or "GMT": the airport's own zone in a Diorama, the reader's on the map. */
export function zoneAbbreviation(timeMs: number, timeZone: string): string {
  let format = zoneFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" });
    zoneFormats.set(timeZone, format);
  }
  const name = format.formatToParts(new Date(timeMs)).find((p) => p.type === "timeZoneName")?.value ?? "";
  return NO_OFFSET.test(name) ? "GMT" : name;
}

/** The device's own time zone, "Europe/London": the reader's. */
export function readerTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The clock at a moment in a zone, titled as the reader's own time or the airport's. */
export function clockFace(timeMs: number, timeZone: string, owner: ClockOwner): ClockFace {
  const zone = zoneAbbreviation(timeMs, timeZone);
  const whose = owner === "reader" ? "Your local time" : "Local time at the airport";
  return { time: clockFormat(timeZone).format(new Date(timeMs)), zone, title: zone ? `${whose} (${zone})` : whose };
}

/**
 * The clock the TimeBar shows: on the world map, the reader's own time and zone (the map is of no one
 * airport, so the last one on show says nothing about it); in a Diorama, the airport's, at the moment
 * the Diorama draws. `reader` is null until the page knows the device's clock (the server's render).
 */
export function shownClock({ onMap, diorama, reader }: { onMap: boolean; diorama: ClockFace; reader: ReaderClock | null }): ClockFace {
  if (!onMap) return diorama;
  return reader ? clockFace(reader.nowMs, reader.timeZone, "reader") : NO_CLOCK;
}
