import { createContext, type MouseEvent as PressEvent, type ReactNode, type Ref, useCallback, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { atListTop, cycle, dragEnd, type Height, HEIGHTS, sheetHeights } from "@/lib/sheet";
import { FADE_BELOW, useMoreBelow } from "./chrome";
import { type SheetControl, type Showing, TITLE } from "./use-sheet";

/**
 * The Sheet (CONTEXT.md): the one panel with everything that is not the map. At the foot of a phone it is dragged
 * between its three heights. At rest its box has the height it stands at; while it moves it is the tallest box,
 * moved by its transform alone (its foot moved back, so that stays at the foot of the screen), so nothing else on
 * the page is laid out or drawn again per move. Docked, it is as tall as what it shows.
 */

const EASE = { duration: 220, easing: "ease-out" };
/** How far a press moves before it is a drag. */
const DRAG_PX = 8;
/** A click this soon after a drag ends is the drag's own. */
const DRAG_CLICK_MS = 60;
/** What Half shows of a list, at the most (what its state needs, when that is less). */
const HALF_MAX_PX = 440;
const NAMES: Record<Height, string> = { tucked: "Tucked", half: "Half", full: "Full" };
/** The states the Sheet has with nothing picked and nothing over them. */
const BASES: readonly Showing[] = ["airport", "map"];
/** What says where the top bar, and the notice under it, end. */
const TOP_CHROME = "[data-top-chrome]";

const SheetContext = createContext<SheetControl | null>(null);
/** The Sheet a part of it is in. */
export function useInSheet(): SheetControl {
  const sheet = useContext(SheetContext);
  if (!sheet) throw new Error("outside the Sheet");
  return sheet;
}

const isShown = (el: Element | null) => !!el?.isConnected && el.checkVisibility({ visibilityProperty: true });
const focusOn = (el: HTMLElement | null | undefined) => el?.focus({ preventScroll: true });

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Moves {
  stop: () => void;
  draw: (px: number) => void;
  rest: (to: Height) => void;
  go: (to: Height) => void;
}

export function Sheet({ control, showing, foot, children }: { control: SheetControl; /** What it shows: its list starts at its top when that changes. */ showing: Showing; foot?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const { docked, hidden, height, frameRef } = control;
  /** How much of it shows now, px, and the height it is at or on its way to. */
  const shownRef = useRef(0);
  const goalRef = useRef<Height>(height);
  const runningRef = useRef<Animation[]>([]);
  const latest = useRef(control);
  useLayoutEffect(() => {
    latest.current = control;
  });

  const moves = useCallback((): Moves => {
    const el = ref.current!;
    const footOf = () => el.querySelector<HTMLElement>("[data-sheet-foot]");
    const stop = () => {
      for (const a of runningRef.current) a.cancel();
      runningRef.current = [];
    };
    /** Drawn `px` tall by its transform, its box as tall as it gets. */
    const draw = (px: number) => {
      const { full } = frameRef.current.measures;
      shownRef.current = px;
      el.dataset.moving = "";
      el.style.height = `${full}px`;
      el.style.transform = `translateY(${full - px}px)`;
      footOf()?.style.setProperty("transform", `translateY(${px - full}px)`);
    };
    /** At rest: a box as tall as the height it stands at. */
    const rest = (to: Height) => {
      shownRef.current = frameRef.current.measures[to];
      el.style.transform = "";
      el.style.height = `${shownRef.current}px`;
      delete el.dataset.moving;
      footOf()?.style.removeProperty("transform");
    };
    const go = (to: Height) => {
      goalRef.current = to;
      frameRef.current.height = to;
      const begin = shownRef.current;
      const { [to]: end, full } = frameRef.current.measures;
      stop();
      if (reducedMotion() || Math.abs(begin - end) < 1) return rest(to);
      draw(end);
      const ease = (target: HTMLElement, sign: 1 | -1) => target.animate([{ transform: `translateY(${sign * (full - begin)}px)` }, { transform: `translateY(${sign * (full - end)}px)` }], EASE);
      const last = footOf();
      runningRef.current = [ease(el, 1), ...(last ? [ease(last, -1)] : [])];
      runningRef.current[0].onfinish = () => {
        stop();
        rest(to);
      };
    };
    return { stop, draw, rest, go };
  }, [frameRef]);

  // Measured as what it shows, the screen or the notice above it change, and never as it moves.
  useLayoutEffect(() => {
    const el = ref.current;
    const page = el?.closest("main");
    if (!el || !page) return;
    const { stop, rest, go } = moves();
    const measure = () => {
      const tall = (selector: string) => el.querySelector<HTMLElement>(selector)?.offsetHeight ?? 0;
      const head = el.querySelector<HTMLElement>("[data-sheet-head]");
      const title = head ? head.offsetTop + head.offsetHeight : 0;
      const inset = Number.parseFloat(getComputedStyle(el).paddingBottom) || 0;
      const top = page.querySelector(TOP_CHROME)?.getBoundingClientRect().bottom ?? 0;
      const measures = sheetHeights(page.clientHeight, Math.min(HALF_MAX_PX, title + tall("[data-sheet-content]") + tall("[data-sheet-foot]")), { inset, title, top });
      const was = frameRef.current.measures;
      Object.assign(frameRef.current, { docked, hidden, top, left: docked ? el.offsetLeft : page.clientWidth, measures });
      page.style.setProperty("--sheet-tucked", `${measures.tucked}px`);
      // What stands on the map above the Sheet (My location) stands above it at Half too.
      page.style.setProperty("--sheet-half", `${measures.half}px`);
      if (docked) {
        stop();
        rest("full");
        el.style.height = "";
      } else if (el.dataset.moving === undefined) rest(goalRef.current);
      // On its way to a height, it goes on to where that now is. A drag is left to the hand that has it.
      else if (runningRef.current.length && HEIGHTS.some((h) => was[h] !== measures[h])) go(goalRef.current);
    };
    measure();
    const seen = new ResizeObserver(measure);
    const watch = () => {
      seen.disconnect();
      for (const part of [page, page.querySelector(TOP_CHROME), ...el.querySelectorAll("[data-sheet-head], [data-sheet-content], [data-sheet-foot]")]) if (part) seen.observe(part);
    };
    watch();
    const changed = new MutationObserver(watch);
    changed.observe(el, { childList: true });
    return () => {
      seen.disconnect();
      changed.disconnect();
    };
  }, [docked, hidden, showing, frameRef, moves]);

  useLayoutEffect(() => {
    if (!docked && goalRef.current !== height) moves().go(height);
    frameRef.current.height = height;
    goalRef.current = height;
  }, [docked, height, frameRef, moves]);

  // What the reader last had the focus on, or pressed: a press elsewhere, as on the map, is theirs to keep.
  const lastRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const seen = (e: Event) => {
      const on = e.target instanceof HTMLElement ? e.target : null;
      lastRef.current = e.type === "focusin" ? on : (on?.closest<HTMLElement>("button, a, input") ?? null);
    };
    document.addEventListener("focusin", seen);
    document.addEventListener("pointerdown", seen, true);
    return () => {
      document.removeEventListener("focusin", seen);
      document.removeEventListener("pointerdown", seen, true);
    };
  }, []);
  /** Whether that has gone or is hidden, and nothing else has the focus. */
  const focusLost = useCallback(() => {
    const at = document.activeElement;
    return (at === document.body || !isShown(at)) && !!lastRef.current && !isShown(lastRef.current);
  }, []);

  const showedRef = useRef(showing);
  /** The row a card was opened from. */
  const rowRef = useRef<string | null>(null);
  useEffect(() => {
    const before = showedRef.current;
    if (before === showing) return;
    showedRef.current = showing;
    const el = ref.current;
    el?.querySelector("[data-sheet-body]")?.scrollTo({ top: 0 });
    if (BASES.includes(before)) rowRef.current = lastRef.current?.dataset.row ?? null;
    if (showing !== "menu" && !focusLost()) return;
    // What had the focus went with what was shown before, or opened this: it goes back to the card's row, else to the title.
    const row = BASES.includes(showing) && rowRef.current ? (el?.querySelector<HTMLElement>(`[data-row="${CSS.escape(rowRef.current)}"]`) ?? null) : null;
    if (isShown(row)) row?.focus();
    else focusOn(el?.querySelector<HTMLElement>(TITLE));
  }, [showing, focusLost]);

  // Tucked hides what may have the focus, and a raise takes away the button that asked for it.
  useEffect(() => {
    const el = ref.current;
    if (docked || !el) return;
    if (height === "tucked" && el.querySelector(".sheet-rest:focus-within")) focusOn(el.querySelector<HTMLElement>("[data-sheet-handle]"));
    else if (!lastRef.current?.isConnected && focusLost()) focusOn(el.querySelector<HTMLElement>(TITLE));
  }, [docked, height, focusLost]);
  // Hide takes its own button with it, as Show does.
  useEffect(() => {
    if (focusLost()) focusOn(document.querySelector<HTMLElement>(hidden ? "[data-sheet-show]" : "[data-sheet-hide]"));
  }, [hidden, focusLost]);

  // A drag anywhere on it moves it; at Full its list scrolls first, and a pull down from the list's top lowers it.
  useEffect(() => {
    const el = ref.current;
    if (!el || docked) return;
    const { stop, draw, go } = moves();
    const bodyOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>("[data-sheet-body]") : null);
    let press: { id: number; y: number; at: number; from: number; list: HTMLElement | null; moving: boolean } | null = null;
    let dragged = false;
    let over = 0;
    const down = (e: PointerEvent) => {
      dragged = false;
      if (!e.isPrimary || e.button !== 0 || (e.target instanceof Element && e.target.closest("input, select, textarea"))) return;
      press = { id: e.pointerId, y: e.clientY, at: e.timeStamp, from: shownRef.current, list: bodyOf(e.target), moving: false };
    };
    const move = (e: PointerEvent) => {
      if (press?.id !== e.pointerId) return;
      const by = e.clientY - press.y;
      if (!press.moving) {
        if (Math.abs(by) < DRAG_PX) return;
        if (press.list && !atListTop(goalRef.current, press.list.scrollTop, by)) {
          press = null;
          return;
        }
        stop();
        press.moving = true;
        el.setPointerCapture(e.pointerId);
      }
      const { tucked, full } = frameRef.current.measures;
      draw(Math.max(tucked, Math.min(full, press.from - by)));
    };
    const up = (e: PointerEvent) => {
      if (press?.id !== e.pointerId) return;
      const { moving, from, at } = press;
      press = null;
      if (!moving) return;
      dragged = true;
      window.clearTimeout(over);
      over = window.setTimeout(() => (dragged = false), DRAG_CLICK_MS);
      const to = e.type === "pointercancel" ? goalRef.current : dragEnd(goalRef.current, frameRef.current.measures, from, shownRef.current, e.timeStamp - at);
      go(to);
      latest.current.settle(to);
    };
    // The press that dragged it is no press of the control under it. One with no pointer (the keyboard, a screen reader) has no detail, and is its own.
    const click = (e: MouseEvent) => {
      if (!dragged || !e.detail) return;
      dragged = false;
      e.preventDefault();
      e.stopPropagation();
    };
    // At Full the list scrolls by itself: a touch's first move says whose the gesture is.
    let touch: { y: number; list: HTMLElement; ours: boolean | null } | null = null;
    const touchDown = (e: TouchEvent) => {
      const list = bodyOf(e.target);
      touch = list && e.touches.length === 1 ? { y: e.touches[0].clientY, list, ours: null } : null;
    };
    const touchMove = (e: TouchEvent) => {
      if (!touch) return;
      touch.ours ??= atListTop(goalRef.current, touch.list.scrollTop, e.touches[0].clientY - touch.y);
      if (touch.ours && e.cancelable) e.preventDefault();
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("click", click, true);
    el.addEventListener("touchstart", touchDown, { passive: true });
    el.addEventListener("touchmove", touchMove, { passive: false });
    return () => {
      window.clearTimeout(over);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("click", click, true);
      el.removeEventListener("touchstart", touchDown);
      el.removeEventListener("touchmove", touchMove);
    };
  }, [docked, frameRef, moves]);

  return (
    <SheetContext value={control}>
      <section ref={ref} data-sheet={docked ? "docked" : "foot"} data-height={docked ? undefined : height} aria-label="Sheet" hidden={hidden} className="sheet bg-surface text-ink">
        <button
          type="button"
          data-sheet-handle
          aria-label={`Sheet height: ${NAMES[height]}`}
          title="Press to change it, or use the up and down arrows"
          onClick={() => control.settle(cycle(height))}
          onKeyDown={(e) => {
            const step = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            control.settle(HEIGHTS[Math.max(0, Math.min(HEIGHTS.length - 1, HEIGHTS.indexOf(height) + step))]);
          }}
          className="sheet-handle"
        >
          <span aria-hidden />
        </button>
        {children}
        {foot && (
          <div data-sheet-foot className="sheet-rest shrink-0 border-t border-hairline px-3 py-1">
            {foot}
          </div>
        )}
      </section>
    </SheetContext>
  );
}

/** What one of the Sheet's states shows, under one name: its title row and the rest of it. */
export const PANE = "flex min-h-0 flex-1 flex-col";

const ROUND = "flex size-[44px] shrink-0 items-center justify-center rounded-full bg-well text-ink";

/** The title row: all of the Sheet that shows at Tucked. */
export function SheetHead({ title, sub, onClose, children, titleRef }: { title: string; sub?: ReactNode; onClose?: () => void; children?: ReactNode; titleRef?: Ref<HTMLHeadingElement> }) {
  const { docked, setHidden } = useInSheet();
  return (
    <div data-sheet-head className="flex min-h-[60px] shrink-0 items-center justify-between gap-2 px-4 py-2 max-[340px]:gap-1 max-[340px]:px-3">
      <div className="min-w-0">
        <h2 ref={titleRef} tabIndex={-1} className="truncate text-[21px] font-bold leading-[26px] tracking-[-0.01em] outline-none max-[340px]:text-lg">
          {title}
        </h2>
        {sub && <p className="text-sm leading-[18px] text-muted">{sub}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {children}
        {onClose && (
          <button type="button" aria-label="Close" onClick={onClose} className={ROUND}>
            <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="m3 3 10 10M13 3 3 13" />
            </svg>
          </button>
        )}
        {docked && (
          <button type="button" data-sheet-hide aria-label="Hide panel" onClick={() => setHidden(true)} className="min-h-[44px] min-w-[44px] rounded-full px-2 text-[15px] font-semibold text-ink-2">
            Hide
          </button>
        )}
      </div>
    </div>
  );
}

/** The title row's main button. */
export const MAIN = "flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-full bg-accent px-4 text-[15px] font-semibold text-on-accent disabled:opacity-45 max-[340px]:px-3";

/** The card's camera switches, the Diorama's and the En-route view's, as cards.tsx marks them. */
const CAMERA_SWITCHES = "[data-camera-switch]";
/** The most frames (about a second and a half) the Cameras button waits for the Sheet to stand at Half before it shows the cameras anyway. */
const REVEAL_MAX_FRAMES = 90;

/**
 * The title row's way to the cameras, at Tucked: up to Half, and the card scrolled so its cameras are in view (the
 * aircraft's photo and type at the card's top can leave them under the fold at Half on a phone).
 */
export function CamerasButton({ onPress }: { onPress: () => void }) {
  const press = (event: PressEvent<HTMLButtonElement>) => {
    const card = event.currentTarget.closest("section");
    const sheet = event.currentTarget.closest<HTMLElement>("[data-sheet]");
    onPress();
    let frames = 0;
    const reveal = () => {
      // Not until the Sheet stands at Half: before then the card's body is not the size it will be.
      const standing = sheet?.dataset.height === "half" && sheet.dataset.moving === undefined;
      if (!standing && ++frames < REVEAL_MAX_FRAMES) return void requestAnimationFrame(reveal);
      // Following in the Diorama, the card has both switches: the last brought up, then the first kept in view.
      const groups = [...(card?.querySelectorAll(CAMERA_SWITCHES) ?? [])];
      groups.at(-1)?.scrollIntoView({ block: "nearest" });
      groups[0]?.scrollIntoView({ block: "nearest" });
    };
    requestAnimationFrame(reveal);
  };
  return (
    <button type="button" aria-label="Cameras" onClick={press} className={ROUND}>
      <svg aria-hidden viewBox="0 0 22 22" className="size-[22px]" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M2 6h12v10H2zM14 10l6-3v8l-6-3z" />
      </svg>
    </button>
  );
}

/**
 * Everything under the title row: the Sheet's one list, which scrolls inside it. `after` scrolls with the list but
 * stands outside `[data-sheet-content]`, so it is not counted in what Half needs.
 */
export function SheetBody({ children, after }: { children: ReactNode; after?: ReactNode }) {
  const [ref, moreBelow] = useMoreBelow<HTMLDivElement>();
  return (
    <div ref={ref} data-sheet-body data-more-below={moreBelow || undefined} className={`sheet-rest sheet-body min-h-0 flex-1 overflow-y-auto overscroll-contain ${FADE_BELOW}`}>
      <div data-sheet-content className="flex flex-col gap-3 px-4 pb-4 pt-1 max-[340px]:px-3">
        {children}
      </div>
      {after}
    </div>
  );
}
