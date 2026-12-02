import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { EnRouteCamera } from "@/lib/globe/en-route";
import { pageLayers } from "@/lib/page-layers";
import { afterMapTap, type Height, overHeight, PICKED, type SheetFrame, START, type TapFlight, tuckFor3D } from "@/lib/sheet";
import { useMedia } from "./chrome";
import { useOverLayer } from "./use-layers";

/** Where the Sheet is docked at the right: every screen but a phone held upright. globals.css has the same. */
export const DOCKED = "(width >= 640px), (orientation: landscape)";

/** The title of what the Sheet shows. */
export const TITLE = "[data-sheet-head] h2";

export type Over = "search" | "menu";

/** What the Sheet shows, under one name: the airport, the World map's airports, a flight's card (by its id), a Journey, or what is over them. */
export type Showing = Over | "airport" | "map" | "overhead" | "journey" | `card ${string}`;

/** The Sheet as the page holds it: above every airport's Diorama, so a switch or a landing leaves it where it is. */
export interface SheetControl {
  docked: boolean;
  /** Docked and hidden: not remembered. */
  hidden: boolean;
  /** What is over the airport or the card in it. */
  over: Over | null;
  /** The height shown, search's and the menu's own while they are open. */
  height: Height;
  /** Where it stands, as it last settled (lib/sheet.ts). */
  frameRef: RefObject<SheetFrame>;
  /** The reader took it to a height, by the handle, a drag or a control that raises it. */
  settle: (height: Height) => void;
  open: (over: Over) => void;
  closeOver: () => void;
  /** A flight was picked: its card shows. */
  picked: () => void;
  /** A tap on empty map: whether the picked flight is let go of. */
  mapTap: (flight: TapFlight) => boolean;
  /** An En-route camera was picked. */
  camera: (camera: EnRouteCamera) => void;
  tuck: () => void;
  setHidden: (hidden: boolean) => void;
}

/** Where search and the menu stand until dragged: search has a phone's keyboard under it. */
const OPENS_AT: Record<Over, Height> = { search: "full", menu: "half" };

export function useSheet(): SheetControl {
  const docked = useMedia(DOCKED);
  const [height, setHeight] = useState<Height>(START);
  const [over, setOver] = useState<{ kind: Over; height: Height } | null>(null);
  const [hidden, setHidden] = useState(false);
  const frameRef = useRef<SheetFrame>({ docked: false, hidden: false, height: START, measures: { tucked: 100, half: 100, full: 100 }, left: 0, top: 68 });
  /** What had the focus before search or the menu took it. */
  const fromRef = useRef<HTMLElement | null>(null);
  /** The frame it gets the focus back in; 0 with none to come. */
  const backRef = useRef(0);
  /**
   * What the actions read: the state as last rendered, and what an action has set since, ahead of the render it asked
   * for. Two writers, on purpose: an action writes what it set at once, so the next action in the same task (a pick's
   * close then its height) reads it, and the layout effect writes the render, which also carries what no action sets
   * (`docked` from the media query, a height lowered by Back through pageLayers). Each action that sets height or
   * over writes it here too, so the effect only ever confirms them.
   */
  const atRef = useRef({ docked, height, over });
  useLayoutEffect(() => {
    atRef.current = { docked, height, over };
  }, [docked, height, over]);
  // A focus return still waiting for its frame is dropped with the Sheet.
  useEffect(() => () => cancelAnimationFrame(backRef.current), []);

  const actions = useMemo(() => {
    /** The height and its layer, in the task that asks for it: a pick's height and card are then one change. */
    const standAt = (next: Height) => {
      atRef.current.height = next;
      if (!atRef.current.docked) pageLayers().setHeight(next, () => setHeight("tucked"));
      setHeight(next);
    };
    /** Closed, unless another took its place or the reader has gone elsewhere, the focus goes back where it came from. */
    const close = (replaced: boolean) => {
      const at = document.activeElement;
      const here = !at || at === document.body || at.closest("[data-sheet] section") !== null;
      atRef.current.over = null;
      setOver(null);
      const from = fromRef.current;
      cancelAnimationFrame(backRef.current);
      backRef.current = 0;
      if (replaced || !here || !from) return;
      backRef.current = requestAnimationFrame(() => {
        backRef.current = 0;
        const now = document.activeElement;
        // Gone elsewhere since, they stay there; the title has it from the Sheet alone.
        if (from.isConnected && (!now || now === document.body || now.matches(TITLE))) from.focus({ preventScroll: true });
      });
    };
    return {
      close,
      settle: (next: Height) => {
        const now = atRef.current.over;
        if (!now) return standAt(next);
        const kept = overHeight(next);
        if (kept) {
          atRef.current.over = { ...now, height: kept };
          setOver(atRef.current.over);
        }
        else close(false);
      },
      open: (kind: Over) => {
        // Opened again before that frame, the focus would be taken out of the field, and what it was to go back to still is.
        const due = backRef.current;
        cancelAnimationFrame(due);
        backRef.current = 0;
        // From one over the other, what had the focus before both gets it back.
        if (!atRef.current.over && !due) fromRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        // At once, so a phone's keyboard comes up for the field the tap opened.
        const next = { kind, height: OPENS_AT[kind] };
        atRef.current.over = next;
        flushSync(() => {
          setHidden(false);
          setOver(next);
        });
      },
      // A pick from search has closed it already, and the focus is the card's.
      closeOver: () => {
        if (atRef.current.over) close(false);
      },
      picked: () => {
        if (atRef.current.over) close(true);
        setHidden(false);
        if (!atRef.current.docked) standAt(PICKED);
      },
      mapTap: (flight: TapFlight) => {
        const { docked: side, height: now, over: shown } = atRef.current;
        if (shown && !side) {
          close(false);
          standAt("tucked");
          return false;
        }
        const next = afterMapTap(side ? "tucked" : now, flight);
        if (!side) standAt(next.height);
        return next.deselect;
      },
      camera: (camera: EnRouteCamera) => standAt(tuckFor3D(atRef.current.height, camera)),
      tuck: () => standAt("tucked"),
      // Hidden, it has nothing open.
      setHidden: (next: boolean) => {
        if (next && atRef.current.over) close(true);
        setHidden(next);
      },
    };
  }, []);
  useOverLayer("search", over?.kind === "search", actions.close);
  useOverLayer("menu", over?.kind === "menu", actions.close);

  // Docked, it stands at no height: Back has nothing to lower.
  useEffect(() => {
    pageLayers().setHeight(docked ? "tucked" : height, () => setHeight("tucked"));
  }, [docked, height]);

  return { docked, hidden: docked && hidden, over: over?.kind ?? null, height: over?.height ?? height, frameRef, ...actions };
}
