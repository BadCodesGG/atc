/**
 * A value worked out again only once it has been held `ms` (of the wall's clock, not the feed's: a recording plays
 * faster), so a card that reads it four times a second still changes it at most that often.
 */
export class Held<T> {
  private value: T | undefined;
  private at = -Infinity;

  constructor(private readonly ms: number) {}

  get(now: number, work: () => T): T {
    if (now - this.at >= this.ms) {
      this.value = work();
      this.at = now;
    }
    return this.value as T;
  }
}
