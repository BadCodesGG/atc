import { arrive, BASE, type CardLayer, depthOf, escape, type Layers, steps } from "./layers";
import { pageAddress, type PageAddress } from "./page-address";
import type { Height } from "./sheet";

/**
 * The layers open on the page now, one history entry each (layers.ts): what opens or closes tells it, and it closes
 * what Back or Escape asks for. Each layer comes with how to close it, so a control that closes it and Back that
 * closes it end alike. Entries are added and gone back over once a task's changes are all in (one layer taking
 * another's place asks nothing of the history), and none while a traversal the page asked for is still to arrive.
 */

/** Closes a layer: Back or Escape asked for it, or another took its place and has the focus. */
export type Close = (replaced: boolean) => void;

type Act = () => void;

/** What of the address it needs. */
export type Entries = Pick<PageAddress, "depth" | "traversing" | "start" | "push" | "back">;

/** What of the document it needs. */
export interface KeySource {
  addEventListener(type: "keydown", listener: (e: KeyboardEvent) => void): void;
  removeEventListener(type: "keydown", listener: (e: KeyboardEvent) => void): void;
}

interface Camera {
  /** Whether a mode other than Orbit is on. */
  on: () => boolean;
  toOrbit: Act;
}

const nothing = () => {};

export class PageLayers {
  private open: Layers = BASE;
  /** The card as it was last told of. */
  private cardShown: CardLayer = { card: false, link: false };
  private closeOver: Close | null = null;
  private closeCard: Act = nothing;
  private closeOverhead: Act = nothing;
  private lower: Act = nothing;
  private camera: Camera | null = null;
  private started = false;
  private queued = false;

  constructor(
    private readonly entries: Entries,
    private readonly keys: KeySource,
  ) {}

  get layers(): Layers {
    return this.open;
  }

  start(): () => void {
    const stop = this.entries.start((depth, asked) => {
      // Where the page asked to go, what has opened since stays open, and gets its entry now.
      if (!asked) this.closeTo(arrive(this.open, depth));
      this.settle();
    });
    this.keys.addEventListener("keydown", this.onKey);
    this.started = true;
    this.settleSoon();
    return () => {
      this.started = false;
      this.keys.removeEventListener("keydown", this.onKey);
      stop();
    };
  }

  /** Search or a menu has opened, in the place of whichever was open; the answer says it has closed. */
  openOver(kind: "search" | "menu", close: Close): () => void {
    const before = this.closeOver;
    this.closeOver = close;
    before?.(true);
    this.change({ over: kind });
    return () => {
      if (this.closeOver !== close) return;
      this.closeOver = null;
      this.change({ over: null });
    };
  }

  /** The card shown (cardOf), and how to let go of its flight. */
  setCard({ card, link }: CardLayer, close: Act): void {
    this.closeCard = close;
    this.cardShown = { card, link };
    this.change({});
  }

  /** Whether Overhead is open, and how to close it. */
  setOverhead(open: boolean, close: Act): void {
    this.closeOverhead = close;
    this.change({ overhead: open });
  }

  /** The Sheet's own height, and how to lower it to Tucked. Docked it has none: Tucked, with nothing to close. */
  setHeight(height: Height, lower: Act): void {
    this.lower = lower;
    this.change({ height });
  }

  /** The Diorama's camera, which Escape returns to Orbit once no layer is left; null while there is none. */
  setCamera(camera: Camera | null): void {
    this.camera = camera;
  }

  private change(part: Partial<Layers>): void {
    const { card, link } = this.cardShown;
    this.open = { ...this.open, card, link, ...part };
    this.settleSoon();
  }

  private readonly onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    const asked = escape(this.open, this.camera?.on() ?? false);
    if (asked.do === "nothing") return;
    e.preventDefault();
    if (asked.do === "orbit") this.camera?.toOrbit();
    else this.closeTo(asked.to);
  };

  /** Down to these layers, each one lost told to close. */
  private closeTo(to: Layers): void {
    const from = this.open;
    this.open = to;
    if (from.over && !to.over) {
      const close = this.closeOver;
      // First, so the layer's own word that it has closed is no change.
      this.closeOver = null;
      close?.(false);
    }
    if ((from.card && !to.card) || (from.link && !to.link)) {
      this.cardShown = { card: to.card, link: to.link };
      this.closeCard();
    }
    if (from.overhead && !to.overhead) this.closeOverhead();
    if (from.height !== "tucked" && to.height === "tucked") this.lower();
    this.settleSoon();
  }

  private settleSoon(): void {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.settle();
    });
  }

  /** The history brought level with what is open. Forward, to where a layer was, is gone back from here. */
  private settle(): void {
    if (!this.started || this.entries.traversing) return;
    const { push, back } = steps(this.entries.depth, depthOf(this.open));
    for (let i = 0; i < push.length; i++) this.entries.push();
    if (back) this.entries.back(back);
  }
}

let page: PageLayers | null = null;

/** The page's own; in the browser only. */
export function pageLayers(): PageLayers {
  return (page ??= new PageLayers(pageAddress(), document));
}
