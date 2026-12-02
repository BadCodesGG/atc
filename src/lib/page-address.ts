import { stamp } from "./layers";

/**
 * The page's address and its entries in the browser's history: the one place either is written.
 *
 * Every write gives the router the address too (given a state of our own, its patched replaceState takes the address
 * as its own; handed its own state back, it would not, and its next refresh would write the old one over it) and
 * keeps the depth of the entry (stamp). An entry of ours is the same view with a layer open, so a traversal to one
 * never changes what the page shows: the address goes with the page to the entry arrived at, and neither the router
 * nor a hashchange listener hears of it. A traversal between addresses edited by hand, at the same depth, is the
 * browser's, as is leaving the site.
 */

type Listener = (e: Event) => void;
type Heard = "popstate" | "hashchange" | "pagehide";

/** What of the window it needs. */
export interface AddressWindow {
  history: Pick<History, "pushState" | "replaceState" | "go"> & { readonly state: unknown };
  location: { readonly href: string };
  /** Where the browser has it: the index says which way a traversal went. */
  navigation?: { readonly currentEntry: { readonly index: number } | null };
  addEventListener(type: Heard, listener: Listener, options: { capture: boolean }): void;
  removeEventListener(type: Heard, listener: Listener, options: { capture: boolean }): void;
}

/** A traversal asked for and not arrived within this long, ms, is taken as refused. */
const GO_MS = 1000;

const hashOf = (href: string) => new URL(href).hash;
const isRouters = (state: unknown) => (state as Record<string, unknown> | null)?.__NA === true;

export class PageAddress {
  /** The page's address, whichever entry the browser is on. */
  private href: string;
  /** The depth of the entry the browser is on. */
  private at: number;
  /** Entries of ours in front of it, which Forward would go to. */
  private ahead = 0;
  /** The browser's own index of the entry it is on, or -1 where it does not say. */
  private index: number;
  /** How many entries back the browser was asked to go and has not yet gone. */
  private going = 0;
  private goTimer: ReturnType<typeof setTimeout> | undefined;
  /** A traversal of ours changed the hash and changed it back: its hashchange is nobody's. */
  private swallow = false;
  private arrived: ((depth: number, asked: boolean) => void) | null = null;

  constructor(private readonly win: AddressWindow) {
    this.href = win.location.href;
    this.at = stamp.read(win.history.state) ?? 0;
    this.index = this.indexNow();
  }

  /** The depth of the entry the browser is on. */
  get depth(): number {
    return this.at;
  }

  /** Whether a traversal the page asked for has not arrived yet: entries wait for it. */
  get traversing(): boolean {
    return this.going > 0;
  }

  /**
   * Listens to the browser, and tells `arrived` of each entry of ours arrived at and whether the page had asked for
   * it. A page loaded on an entry that had layers open (a reload) has none now: what listens goes back over them.
   */
  start(arrived: (depth: number, asked: boolean) => void): () => void {
    this.arrived = arrived;
    this.win.addEventListener("popstate", this.onPop, { capture: true });
    this.win.addEventListener("hashchange", this.onHash, { capture: true });
    // A refresh may have dropped the depth a reload reads.
    this.win.addEventListener("pagehide", this.onHide, { capture: true });
    this.mark();
    return () => {
      this.arrived = null;
      this.win.removeEventListener("popstate", this.onPop, { capture: true });
      this.win.removeEventListener("hashchange", this.onHash, { capture: true });
      this.win.removeEventListener("pagehide", this.onHide, { capture: true });
    };
  }

  /** Writes the page's address, in the entry the browser is on. */
  write(url: string | URL): void {
    const { history } = this.win;
    // The router patches the history from an effect after the page's own: before then its state is kept, and it is told a microtask later.
    const patched = Object.hasOwn(history, "replaceState");
    history.replaceState(stamp(patched ? null : history.state, this.at), "", url);
    this.href = this.win.location.href;
    if (patched) return;
    queueMicrotask(() => {
      if (Object.hasOwn(history, "replaceState")) this.write(this.win.location.href);
    });
  }

  /** Takes a parameter out of the address: one the page opened on and has acted on. */
  drop(param: string): void {
    const url = new URL(this.win.location.href);
    if (!url.searchParams.has(param)) return;
    url.searchParams.delete(param);
    this.write(url);
  }

  /** Adds an entry, one deeper, at the same address. The entry left is marked again first: a refresh drops the depth from the entry it is on. */
  push(): void {
    this.mark();
    this.ahead = 0;
    this.win.history.pushState(stamp(this.win.history.state, this.at + 1), "");
    this.at++;
    this.index = this.indexNow();
  }

  /** Goes back `n` entries of ours. */
  back(n: number): void {
    this.going = n;
    this.goTimer = setTimeout(() => {
      this.going = 0;
    }, GO_MS);
    this.win.history.go(-n);
  }

  /** The depth into the entry the browser is on, beside all it has. */
  private mark(): void {
    const { history } = this.win;
    history.replaceState(stamp(history.state, this.at), "");
  }

  private readonly onPop: Listener = (e) => {
    const { state } = e as PopStateEvent;
    const depth = stamp.read(state);
    const asked = this.going;
    const from = this.index;
    this.index = this.indexNow();
    // The router's, its depth dropped by a refresh, and in front: those behind that hold a layer were marked as they were left.
    const forward = this.index >= 0 ? this.index > from : this.ahead > 0;
    const dropped = depth === null && isRouters(state) && forward;
    if (!asked && !dropped && (depth === null || depth === this.at)) {
      this.ahead = 0;
      this.href = this.win.location.href;
      // An address edited by hand has an entry with nothing in it: written as any other, it is the router's and has its depth.
      if (!state) this.write(this.href);
      return;
    }
    e.stopImmediatePropagation();
    const to = depth ?? (asked ? this.at - asked : this.at + 1);
    const expected = asked > 0 && to === this.at - asked;
    clearTimeout(this.goTimer);
    this.going = 0;
    this.ahead = Math.max(0, this.ahead + this.at - to);
    this.at = to;
    this.swallow = hashOf(this.win.location.href) !== hashOf(this.href);
    // With the router's own state in it, the router takes no notice: for it the page never left this address.
    this.win.history.replaceState(stamp(state, to), "", this.href);
    this.arrived?.(to, expected);
  };

  private indexNow(): number {
    return this.win.navigation?.currentEntry?.index ?? -1;
  }

  private readonly onHide: Listener = () => this.mark();

  private readonly onHash: Listener = (e) => {
    if (!this.swallow) return;
    this.swallow = false;
    e.stopImmediatePropagation();
  };
}

let page: PageAddress | null = null;

/** The page's own; in the browser only. */
export function pageAddress(): PageAddress {
  return (page ??= new PageAddress(window));
}
