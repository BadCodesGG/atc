import { describe, expect, it } from "vitest";
import { dismissed, type Notice, shownNotice } from "./notices";

const n = (kind: Notice["kind"], text: string = kind): Notice => ({ kind, text });

describe("the notice strip", () => {
  it("shows the most urgent first: an emergency, the feed, the camera, an alert, then information", () => {
    const all = [n("info"), n("alert"), n("camera"), n("feed"), n("emergency")];
    const seen: string[] = [];
    let gone: ReadonlySet<string> = new Set();
    for (let next = shownNotice(all, gone); next; next = shownNotice(all, gone)) {
      seen.push(next.kind);
      gone = dismissed(all, gone, next);
    }
    expect(seen).toEqual(["emergency", "feed", "camera", "alert", "info"]);
  });
  it("shows the first of two as urgent", () => expect(shownNotice([n("feed", "a"), n("feed", "b")], new Set())?.text).toBe("a"));
  it("shows nothing with nothing to say", () => expect(shownNotice([], new Set())).toBeNull());
  it("keeps a dismissed notice gone while it goes on being said", () => {
    const gone = dismissed([n("feed")], new Set(), n("feed"));
    expect(shownNotice([n("feed")], gone)).toBeNull();
    expect(shownNotice([n("feed", "another")], gone)?.text).toBe("another");
  });
  it("keeps two that say the same apart by their kind", () => {
    const both = [n("feed", "same"), n("info", "same")];
    expect(shownNotice(both, dismissed(both, new Set(), both[0]))).toEqual(both[1]);
  });
  it("forgets what is no longer said, so it shows again when it comes back", () => {
    const gone = dismissed([n("feed")], new Set(), n("feed"));
    const later = dismissed([n("info")], gone, n("info"));
    expect(shownNotice([n("feed")], later)?.kind).toBe("feed");
  });
});
