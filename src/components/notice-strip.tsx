import { useRef, useState, useSyncExternalStore } from "react";
import type { Alert } from "@/lib/alerts";
import { currentFeedStatus, type FeedChannel, liveDot, type LiveState, watchFeed } from "@/lib/feed-health";
import { dismissed, type Notice, shownNotice, stillGone } from "@/lib/notices";
import type { RadarControl } from "./use-radar";

/** What the feed's state says, in words that hold still: its age is in the time bar. */
const FEED: Partial<Record<LiveState, string>> = {
  stale: "The live feed is running late, so aircraft may be further on than shown.",
  offline: "The live feed can't be reached. Aircraft stay where they were last seen.",
};

interface Dismissable extends Notice {
  /** Lets go of it at its source, where that keeps it until it is dismissed. */
  letGo?: () => void;
}

interface Sources {
  alerts: { heard: readonly Alert[]; dismiss: (alert: Alert) => void };
  channel: FeedChannel;
  /** A replay shows the past, which the live feed's state says nothing of. */
  replaying: boolean;
  /** The 3D view gave way to Map. */
  camera: string | null;
  /** Why there is no traffic to show. */
  traffic: string | null;
  radar: RadarControl;
  /** A followed flight the address asked to follow again could not be (follow-link.ts), and letting go of that. */
  resume: string | null;
  dismissResume: () => void;
}

/** Everything the page has to say now, as notices. */
export function useNotices({ alerts, channel, replaying, camera, traffic, radar, resume, dismissResume }: Sources): Dismissable[] {
  const feed = useSyncExternalStore(
    watchFeed,
    () => FEED[liveDot(currentFeedStatus(channel), replaying).state],
    () => undefined,
  );
  const notices: Dismissable[] = alerts.heard.map((alert) => ({ kind: alert.kind === "emergency" ? "emergency" : "alert", text: `${alert.title}. ${alert.body}`, letGo: () => alerts.dismiss(alert) }));
  if (feed) notices.push({ kind: "feed", text: feed });
  if (camera) notices.push({ kind: "camera", text: camera });
  if (resume) notices.push({ kind: "info", text: resume, letGo: dismissResume });
  if (traffic) notices.push({ kind: "info", text: traffic });
  if (radar.on && radar.status === "unavailable") notices.push({ kind: "info", text: "Radar unavailable right now" });
  return notices;
}

/** The one strip under the top bar: the most urgent notice the reader has not dismissed, read out as it changes. */
export function NoticeStrip({ notices }: { notices: readonly Dismissable[] }) {
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const stripRef = useRef<HTMLDivElement>(null);
  const kept = stillGone(notices, gone);
  if (kept !== gone) setGone(kept);
  const notice = shownNotice(notices, kept) as Dismissable | null;
  const dismiss = () => {
    if (!notice) return;
    if (notice.letGo) notice.letGo();
    const now = notice.letGo ? kept : dismissed(notices, kept, notice);
    setGone(now);
    // The last one takes the button that has the focus with it: the focus goes to the menu's, in the same top bar.
    if (!shownNotice(notices.filter((other) => other !== notice), now)) stripRef.current?.closest("[data-top-chrome]")?.querySelector<HTMLElement>("[data-open-menu]")?.focus({ preventScroll: true });
  };
  return (
    <div ref={stripRef} role="status">
      {notice && (
        <div data-notice={notice.kind} className={`mt-2 flex items-center gap-1 rounded-2xl pl-4 pr-1 shadow-[0_0_0_1px_var(--color-hairline)] ${notice.kind === "emergency" ? "bg-[#a3201c] text-white" : "bg-surface text-ink"}`}>
          <p data-en-route-notice={notice.kind === "camera" || undefined} className="min-w-0 flex-1 py-3 text-sm leading-[1.35]">
            {notice.text}
          </p>
          <button type="button" aria-label="Dismiss" onClick={dismiss} className="flex size-[44px] shrink-0 items-center justify-center rounded-full">
            <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="m3 3 10 10M13 3 3 13" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
