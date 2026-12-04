import type { AddressWindow } from "../page-address";

type State = Record<string, unknown> | null;
type Listener = (e: Event) => void;
type Heard = Parameters<AddressWindow["addEventListener"]>[0];

/** The state the router puts in its entries. */
export const ROUTERS = { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: { tree: "page" } };

/**
 * A browser's history and, once `router()` is called, Next 16.4's router over it, as far as the page's address is
 * concerned: its patched replaceState and pushState, its popstate listener and its refresh (read in Next's
 * app-router.js, and checked against the real ones by e2e/chrome/back.spec.ts). A traversal is asynchronous, as in a
 * browser: `arrive()` lets the ones asked for happen.
 */
export class FakeBrowser implements AddressWindow {
  readonly entries: { state: State; url: string }[];
  index = 0;
  /** Whether Back went past the page's first entry. */
  left = false;
  /** The router's own address, and the times it reloaded the page or moved to another address by itself. */
  routerUrl = "";
  reloads = 0;
  traversed: string[] = [];
  readonly heard: string[] = [];
  private asked: number[] = [];
  private readonly listeners: { type: string; listener: Listener; capture: boolean }[] = [];
  readonly history: AddressWindow["history"];

  constructor(url: string, state: State = { ...ROUTERS }) {
    this.entries = [{ state, url }];
    const entry = () => this.entries[this.index];
    this.history = Object.create({
      replaceState: (data: State, _: string, to?: string | URL | null) => this.replace(data, to),
      pushState: (data: State, _: string, to?: string | URL | null) => this.add(data, to),
      go: (n: number) => void this.asked.push(n),
      get state() {
        return entry().state;
      },
    });
    this.addEventListener("hashchange", () => void this.heard.push(this.location.href), { capture: false });
  }

  /** A browser with the Navigation API; one without it has none (older = true). */
  older = false;
  get navigation(): AddressWindow["navigation"] {
    return this.older ? undefined : { currentEntry: { index: this.index } };
  }

  /** The page is reloaded or left. */
  hide(): void {
    this.dispatch("pagehide");
  }

  get location(): { href: string } {
    return { href: this.entries[this.index].url };
  }

  addEventListener(type: Heard, listener: Listener, options: { capture: boolean }): void {
    this.listeners.push({ type, listener, capture: options.capture });
  }

  removeEventListener(type: Heard, listener: Listener, options: { capture: boolean }): void {
    const i = this.listeners.findIndex((l) => l.type === type && l.listener === listener && l.capture === options.capture);
    if (i >= 0) this.listeners.splice(i, 1);
  }

  /** What listens: the test's own for the hash, and the router's, with nothing of the page's. */
  get listening(): string[] {
    return this.listeners.map((l) => l.type);
  }

  /** The router's effect runs: it patches the history and listens. */
  router(): void {
    this.routerUrl = this.location.href;
    const take = (data: State, url?: string | URL | null): State => {
      const now = this.entries[this.index].state;
      if (url) this.routerUrl = new URL(url, this.location.href).href;
      return { ...data, ...(now?.__NA || url ? ROUTERS : {}) };
    };
    const own = (data: State) => data?.__NA === true;
    Object.assign(this.history, {
      replaceState: (data: State, _: string, url?: string | URL | null) => this.replace(own(data) ? data : take(data, url), url),
      pushState: (data: State, _: string, url?: string | URL | null) => this.add(own(data) ? data : take(data, url), url),
    });
    this.addEventListener(
      "popstate",
      (e) => {
        const { state } = e as PopStateEvent;
        if (!state) return;
        if (!state.__NA) this.reloads++;
        else this.traversed.push((this.routerUrl = this.location.href));
      },
      { capture: false },
    );
  }

  /** router.refresh(): the router's address is written over the entry's, and its state in the place of whatever the entry had. */
  refresh(): void {
    this.replace({ ...ROUTERS }, this.routerUrl);
  }

  /** The reader edits the hash by hand. */
  edit(url: string): void {
    const from = this.location.href;
    this.add(null, url);
    this.dispatch("popstate", null);
    if (new URL(from).hash !== new URL(this.location.href).hash) this.dispatch("hashchange");
  }

  /** The reader's own Back (-1) or Forward (1). */
  press(n: number): void {
    const to = this.index + n;
    if (to < 0) this.left = true;
    if (!this.entries[to]) return;
    // The browser compares the addresses of the two entries, whatever a listener has written meanwhile.
    const changed = new URL(this.location.href).hash !== new URL(this.entries[to].url).hash;
    this.index = to;
    this.dispatch("popstate", this.entries[to].state);
    if (changed) this.dispatch("hashchange");
  }

  /** The traversals the page asked for happen. */
  arrive(): void {
    const asked = this.asked;
    this.asked = [];
    for (const n of asked) this.press(n);
  }

  private replace(state: State, url?: string | URL | null): void {
    this.entries[this.index] = { state, url: url ? new URL(url, this.location.href).href : this.location.href };
  }

  private add(state: State, url?: string | URL | null): void {
    const to = url ? new URL(url, this.location.href).href : this.location.href;
    this.entries.splice(++this.index, Infinity, { state, url: to });
  }

  private dispatch(type: string, state: State = null): void {
    let stopped = false;
    const event = { type, state, stopImmediatePropagation: () => (stopped = true) } as unknown as Event;
    for (const capture of [true, false])
      for (const l of [...this.listeners]) if (l.type === type && l.capture === capture && !stopped) l.listener(event);
  }
}
