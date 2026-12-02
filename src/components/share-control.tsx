import { useEffect, useId, useRef, useState } from "react";
import { RING } from "./shadows";
import { usePopover } from "./use-popover";

/**
 * The share button at the end of the time bar: it makes a link to the view as it is (the page builds it,
 * see lib/share-link.ts), copies it with the Clipboard API, and shows it in a field either way. Where the
 * API is missing or refuses (an insecure origin, a denied permission), the field is selected and the
 * panel says to copy it by hand, so the link is never out of reach.
 */

const ICON = (
  <svg aria-hidden viewBox="0 0 16 16" className="size-4">
    <path d="M8 10V2.5M5 5l3-3 3 3M3.5 8.5v4a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1v-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

type Copy = "copied" | "manual";

interface ShareControlProps {
  /** The link to the view as it is now, made when the button is pressed. */
  getLink: () => string;
  /** Replaying: the replay's time is not in the link, and the panel says so. */
  replaying: boolean;
  /** After My location: what the link leaves out (the reader's position), made when the button is pressed. */
  getNote?: () => string | null;
}

export function ShareControl({ getLink, replaying, getNote }: ShareControlProps) {
  const { open, setOpen, buttonRef, rootProps } = usePopover();
  const panelId = useId();
  const field = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState("");
  const [copy, setCopy] = useState<Copy | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const copyLink = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopy("copied");
    } catch {
      setCopy("manual");
    }
  };

  // Shown selected, so a press of Ctrl+C (or a long press) takes it where the Clipboard API would not.
  useEffect(() => {
    if (open) field.current?.select();
  }, [open, link, copy]);

  const press = () => {
    if (open) return setOpen(false);
    const made = getLink();
    setNote(getNote?.() ?? null);
    setLink(made);
    setCopy(null);
    setOpen(true);
    void copyLink(made);
  };

  return (
    // The panel takes a row of the Sheet's foot, above the bar's: the Sheet would cut one hung over it.
    <div {...rootProps} className="contents">
      <button
        ref={buttonRef}
        type="button"
        aria-label="Share this view"
        title="Copy a link to this view"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={press}
        className="ml-auto flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px] text-ink-2 outline-none hover:bg-well focus-visible:shadow-[0_0_0_2px_var(--color-ink)]"
      >
        {ICON}
      </button>
      {open && (
        <section
          id={panelId}
          aria-label="Share this view"
          className="order-first flex min-w-0 basis-full flex-col gap-2 py-2"
        >
          <h2 className="text-base font-bold tracking-[-0.01em]">Share this view</h2>
          <p aria-live="polite" data-share-state={copy ?? "making"} className="text-[13px] text-ink-2">
            {copy === "copied" ? "Link copied. It opens this airport, flight, camera, style and filters." : copy === "manual" ? "Copy the link below: this browser would not let the page do it." : "Copying the link..."}
          </p>
          <div className="flex gap-2">
            <label htmlFor={`${panelId}-link`} className="sr-only">
              Link to this view
            </label>
            <input
              ref={field}
              id={`${panelId}-link`}
              readOnly
              value={link}
              onFocus={(e) => e.currentTarget.select()}
              className={`h-11 w-0 min-w-0 flex-1 rounded-xl bg-well px-3 text-base text-ink outline-none focus-visible:shadow-[0_0_0_2px_var(--color-ink)] ${RING}`}
            />
            <button type="button" onClick={() => void copyLink(link)} className="min-h-[44px] shrink-0 rounded-full bg-accent px-4 text-sm font-semibold text-on-accent">
              Copy
            </button>
          </div>
          {note && (
            <p data-share-location className="text-xs text-muted">
              {note}
            </p>
          )}
          {replaying && (
            <p data-share-replay className="text-xs text-muted">
              Replay time can&apos;t be shared: the link opens live.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
