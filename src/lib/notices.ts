import type { Alert } from "./alerts";

/** The notice strip under the top bar: of everything there is to say, which is shown, and what the reader has dismissed. */

/** Most urgent first. */
const URGENCY = ["emergency", "feed", "camera", "alert", "info"] as const;

export interface Notice {
  kind: (typeof URGENCY)[number];
  text: string;
}

const idOf = (n: Notice) => `${n.kind}:${n.text}`;

/** The one shown: the most urgent not dismissed, the first of equals. */
export function shownNotice(notices: readonly Notice[], gone: ReadonlySet<string>): Notice | null {
  for (const kind of URGENCY) {
    const n = notices.find((x) => x.kind === kind && !gone.has(idOf(x)));
    if (n) return n;
  }
  return null;
}

/** What stays dismissed: what is still said. What is not is forgotten, so it shows when it is said again. The same set while nothing is. */
export function stillGone(notices: readonly Notice[], gone: ReadonlySet<string>): ReadonlySet<string> {
  const said = new Set(notices.map(idOf));
  return [...gone].every((id) => said.has(id)) ? gone : new Set([...gone].filter((id) => said.has(id)));
}

/** What is dismissed once `notice` is. What is no longer said is forgotten, so it shows when it is said again. */
export function dismissed(notices: readonly Notice[], gone: ReadonlySet<string>, notice: Notice): ReadonlySet<string> {
  return new Set([...stillGone(notices, gone), idOf(notice)]);
}

/** The alerts kept until they are dismissed, at the most. */
const HEARD = 5;

export const sameAlert = (a: Alert, b: Alert) => a.kind === b.kind && a.id === b.id && a.title === b.title && a.body === b.body;

/** The alerts not dismissed yet once this one is heard, the newest first. Past the most kept, the oldest goes, an emergency last. */
export function hear(heard: readonly Alert[], alert: Alert): readonly Alert[] {
  const next = [alert, ...heard.filter((a) => !sameAlert(a, alert))];
  if (next.length <= HEARD) return next;
  // With emergencies alone it finds none, and -1 is the oldest of them.
  return next.toSpliced(next.findLastIndex((a) => a.kind !== "emergency"), 1);
}
