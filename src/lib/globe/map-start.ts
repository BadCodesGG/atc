import { mapHashCamera, withoutBadMapHash } from "./camera";

/**
 * What an address's hash comes to as the page opens, or as it is edited before the map is made: the hash to keep
 * (a `#map=` with no usable view dropped, anything else kept), and whether it names a view, which the map opens on.
 * Decided without the map: a bad hash does not wait for it, nor have it made early.
 */
export function openingHash(hash: string): { hash: string; named: boolean } {
  const kept = withoutBadMapHash(hash);
  return { hash: kept, named: mapHashCamera(kept) !== null };
}

/**
 * The World map's start. With the Diorama leading the map is made late (`due`), so the reader can ask for something
 * that needs it before it is there (a pick of another airport, a zoom out, a flight to follow on it): `whenSettled` makes
 * the map due at once and runs that as soon as the map can take it. The last thing asked for is the one that runs.
 */
export class MapStart {
  /** Resolves when the map is to be made. */
  readonly due: Promise<void>;
  /** Makes the map due. */
  readonly makeDue: () => void;
  private settled = false;
  private act: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    let makeDue = () => {};
    this.due = new Promise<void>((resolve) => (makeDue = resolve));
    this.makeDue = makeDue;
  }

  /** Whether something asked for is still waiting to run. */
  get waiting(): boolean {
    return this.act !== null;
  }

  /** Runs `act` at once when the map is settled; otherwise once it is, or after `withinMs` (if given) with no map there. */
  whenSettled(act: () => void, withinMs?: number): void {
    if (this.settled) return act();
    this.makeDue();
    this.act = act;
    clearTimeout(this.timer);
    if (withinMs !== undefined) this.timer = setTimeout(() => this.run(), withinMs);
  }

  /** The map is made and on the Diorama's camera, or there will be none. */
  settle(): void {
    if (this.settled) return;
    this.settled = true;
    this.run();
  }

  /** The map is gone, and what was asked of it with it. */
  unsettle(): void {
    this.settled = false;
    this.act = null;
    clearTimeout(this.timer);
  }

  private run(): void {
    const act = this.act;
    this.act = null;
    clearTimeout(this.timer);
    act?.();
  }
}
