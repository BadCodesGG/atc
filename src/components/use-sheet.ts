import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { EnRouteCamera } from "@/lib/globe/en-route";
import { pageLayers } from "@/lib/page-layers";
import { afterMapTap, type Height, overHeight, PICKED, type SheetFrame, START, tuckFor3D } from "@/lib/sheet";
import { useMedia } from "./chrome";
import { useOverLayer } from "./use-layers";

/** Where the Sheet is docked at the right: every screen but a phone held upright. globals.css has the same. */
export const DOCKED = "(width >= 640px), (orientation: landscape)";

export type Over = "search" | "menu";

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
  mapTap: (flight: { picked: boolean; following: boolean }) => boolean;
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
  /** The frame it gets the focus back in. */
  const backRef = useRef(0);
  const atRef = useRef({ docked, height, over });
  useEffect(() => {
    atRef.current = { docked, height, over };
  });

  const acts = useMemo(() => {
    /** The layer with the state, in the task that asks for it: a pick's height and card are then one change. */
    const own = (next: Height) => {
      atRef.current.height = next;
      if (!atRef.current.docked) pageLayers().setHeight(next, () => setHeight("tucked"));
      setHeight(next);
    };
    /** Closed, unless another took its place, the focus goes back where it came from. */
    const close = (replaced: boolean) => {
      atRef.current.over = null;
      setOver(null);
      const from = fromRef.current;
      cancelAnimationFrame(backRef.current);
      if (!replaced && from) backRef.current = requestAnimationFrame(() => from.isConnected && from.focus({ preventScroll: true }));
    };
    return {
      close,
      settle: (next: Height) => {
        const now = atRef.current.over;
        if (!now) return own(next);
        const kept = overHeight(next);
        if (kept) setOver({ ...now, height: kept });
        else close(false);
      },
      open: (kind: Over) => {
        // Opened again before that frame, it would be taken out of the field.
        cancelAnimationFrame(backRef.current);
        // From one over the other, what had the focus before both gets it back.
        if (!atRef.current.over) fromRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        // At once, so a phone's keyboard comes up for the field the tap opened.
        flushSync(() => {
          setHidden(false);
          setOver({ kind, height: OPENS_AT[kind] });
        });
      },
      closeOver: () => close(false),
      picked: () => {
        if (atRef.current.over) close(true);
        setHidden(false);
        if (!atRef.current.docked) own(PICKED);
      },
      mapTap: (flight: { picked: boolean; following: boolean }) => {
        const { docked: side, height: now, over: shown } = atRef.current;
        if (shown && !side) {
          close(false);
          return false;
        }
        const next = afterMapTap(side ? "tucked" : now, flight);
        if (!side) own(next.height);
        return next.deselect;
      },
      camera: (camera: EnRouteCamera) => own(tuckFor3D(atRef.current.height, camera)),
      tuck: () => own("tucked"),
      setHidden,
    };
  }, []);
  useOverLayer("search", over?.kind === "search", acts.close);
  useOverLayer("menu", over?.kind === "menu", acts.close);

  // Docked, it stands at no height: Back has nothing to lower.
  useEffect(() => {
    pageLayers().setHeight(docked ? "tucked" : height, () => setHeight("tucked"));
  }, [docked, height]);

  return { docked, hidden: docked && hidden, over: over?.kind ?? null, height: over?.height ?? height, frameRef, ...acts };
}
