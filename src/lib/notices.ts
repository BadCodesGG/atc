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

/** What is dismissed once `notice` is. What is no longer said is forgotten, so it shows when it is said again. */
export function dismissed(notices: readonly Notice[], gone: ReadonlySet<string>, notice: Notice): ReadonlySet<string> {
  const said = new Set(notices.map(idOf));
  return new Set([...[...gone].filter((id) => said.has(id)), idOf(notice)]);
}
