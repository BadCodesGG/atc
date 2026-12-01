import { describe, expect, it } from "vitest";
import { dismissed, hear, type Notice, shownNotice, stillGone } from "./notices";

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

describe("what stays dismissed", () => {
  const late = n("feed", "late");
  const gone = dismissed([late], new Set(), late);

  it("is the same set while what was dismissed is still said", () => expect(stillGone([late, n("info")], gone)).toBe(gone));
  it("forgets what is no longer said, so it shows when it is said again", () => {
    const forgotten = stillGone([n("info")], gone);
    expect(forgotten.size).toBe(0);
    expect(shownNotice([late], forgotten)).toEqual(late);
  });
  it("keeps the rest of it as it forgets one", () => {
    const radar = n("info", "radar");
    const both = dismissed([late, radar], gone, radar);
    expect([...stillGone([radar], both)]).toEqual(["info:radar"]);
  });
});

describe("alerts heard", () => {
  const alert = (id: string, body = "") => ({ kind: "landing" as const, id, title: id, body });

  it("are kept the newest first", () => expect(hear([alert("a")], alert("b")).map((a) => a.id)).toEqual(["b", "a"]));
  it("are kept once: the same one heard again is the newest", () => expect(hear([alert("a"), alert("b")], alert("b")).map((a) => a.id)).toEqual(["b", "a"]));
  it("are kept apart when they say different things of one aircraft", () => expect(hear([alert("a", "one")], alert("a", "two"))).toHaveLength(2));
  it.each([{ id: "b" }, { kind: "takeoff" as const }, { title: "b" }])("are kept apart by what they are about: %o", (part) => expect(hear([alert("a")], { ...alert("a"), ...part })).toHaveLength(2));
  it("lose the oldest emergency with nothing else to lose", () => {
    const all = ["a", "b", "c", "d", "e", "f"].reduce((list, id) => hear(list, { ...alert(id), kind: "emergency" as const }), hear([], { ...alert("0"), kind: "emergency" as const }));
    expect(all.map((a) => a.id)).toEqual(["f", "e", "d", "c", "b"]);
  });
  it("are kept five at the most, an emergency the last to go", () => {
    const heard = ["a", "b", "c", "d"].reduce((list, id) => hear(list, alert(id)), hear([], { ...alert("7700"), kind: "emergency" as const }));
    expect(hear(heard, alert("e")).map((a) => a.id)).toEqual(["e", "d", "c", "b", "7700"]);
  });
});
