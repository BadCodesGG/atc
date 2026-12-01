import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import type { CardLayer } from "@/lib/layers";
import { type Close, pageLayers } from "@/lib/page-layers";

/** The page listens for Back and Escape while it is up. */
export function usePageLayers(): void {
  useEffect(() => pageLayers().start(), []);
}

/** The latest of what a render passes, for a listener kept across renders. */
function useLatest<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

/** Search, or a menu or picker, is a layer while `open`: Back, Escape or another taking its place (`replaced`) closes it. */
export function useOverLayer(kind: "search" | "menu", open: boolean, close: Close): void {
  const latest = useLatest(close);
  useEffect(() => {
    if (!open) return;
    return pageLayers().openOver(kind, (replaced) => latest.current(replaced));
  }, [kind, open, latest]);
}

/** A menu or picker behind a button, which gets the focus back as it closes. */
export function useMenuLayer(open: boolean, setOpen: (open: false) => void, button: RefObject<HTMLElement | null>): void {
  useOverLayer("menu", open, (replaced) => {
    setOpen(false);
    if (!replaced) button.current?.focus();
  });
}

/**
 * The phone's open list is the Sheet's height until there is a Sheet: raised while `open`, and Back and Escape
 * lower it.
 */
export function useHeightLayer(open: boolean, lower: () => void): void {
  const latest = useLatest(lower);
  useEffect(() => {
    if (!open) return;
    pageLayers().setHeight("half", () => latest.current(), true);
    return () => pageLayers().setHeight("tucked", () => {});
  }, [open, latest]);
}

/** The card of the flight on show (cardOf) is a layer, `id` the flight's; Back and Escape let go of it. */
export function useCardLayer({ id, card, link }: CardLayer & { id: string | null }, letGo: () => void): void {
  const latest = useLatest(letGo);
  // With the flight: one let go of and another picked before a render is a card opened again.
  useEffect(() => pageLayers().setCard({ card, link }, () => latest.current()), [id, card, link, latest]);
  useEffect(() => () => pageLayers().setCard({ card: false, link: false }, () => {}), []);
}

/** The Diorama's camera, which Escape returns to Orbit once no layer is left. */
export function useCameraLayer(on: () => boolean, toOrbit: () => void): void {
  const latest = useLatest({ on, toOrbit });
  useEffect(() => {
    const layers = pageLayers();
    layers.setCamera({ on: () => latest.current.on(), toOrbit: () => latest.current.toOrbit() });
    return () => layers.setCamera(null);
  }, [latest]);
}
