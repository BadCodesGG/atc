import { useEffect, useState } from "react";
import { type AircraftPhoto, photos, photosEnabled } from "@/lib/aircraft-photo";

/** A reader sweeping through the flights does not ask Planespotters about each: only the one they stop on. */
export const SETTLE_MS = 400;

/** "asking" until our photo route has answered; then the photo, or null when there is none or it could not be had. */
type Answer = "asking" | AircraftPhoto | null;

/** The aircraft's photo as far as it is known; null at once on a page that asks for none (a fixture). */
function usePhoto(hex: string): Answer {
  // A card is only drawn in the browser (it needs a pick), but the guard keeps a server render from throwing.
  const [answer, setAnswer] = useState<Answer>(() => (typeof window !== "undefined" && photosEnabled(window.location.search) ? "asking" : null));
  useEffect(() => {
    if (!photosEnabled(window.location.search)) return;
    let current = true;
    const timer = window.setTimeout(() => {
      void photos.get(hex).then((found) => {
        if (current) setAnswer(found);
      });
    }, SETTLE_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [hex]);
  return answer;
}

/**
 * The flight card's photo, from Planespotters.net, at the top of the card, on terms that fix its shape: the
 * photographer's name is text with the picture, and the picture is a plain link to the photo's page.
 *
 * Its room is kept from the pick, at a fixed height and counted in what Half needs (it is part of the card's
 * content, which the Sheet measures), so a photo that arrives
 * late moves nothing, neither the card's controls nor the Sheet. With no photo, a refusal, or a picture that
 * will not load, the room goes (once, when that is known): no box and no gap. Keyed by the aircraft, so a new
 * flight starts clean.
 */
export function CardPhoto({ hex }: { hex: string }) {
  const answer = usePhoto(hex);
  const [shown, setShown] = useState(false);
  const [broken, setBroken] = useState(false);
  if (answer === null || broken) return null;
  const photo = answer === "asking" ? null : answer;
  return (
    <div data-photo-room className="h-[140px] shrink-0">
      {photo && (
        // Not displayed until the picture has loaded, so a broken one never shows a box.
        <figure data-photo hidden={!shown} className="flex h-full flex-col gap-1">
          <a href={photo.link} target="_blank" rel="noopener" className="block min-h-0 flex-1 overflow-hidden rounded-md bg-well outline-offset-2">
            {/* The CDN's own URL, as the API gave it: the terms allow no proxy, rewrite or copy of the image. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photo.src}
              alt={`Photo of aircraft ${hex.toUpperCase()}`}
              width={photo.width}
              height={photo.height}
              decoding="async"
              onLoad={() => setShown(true)}
              onError={() => setBroken(true)}
              className="block h-full w-full object-cover"
            />
          </a>
          <figcaption className="flex h-4 min-w-0 items-baseline gap-2 text-xs leading-4 text-muted">
            <span className="min-w-0 truncate">Photo: {photo.photographer}</span>
            <a href={photo.link} target="_blank" rel="noopener" className="shrink-0 underline underline-offset-2">
              Planespotters.net
            </a>
          </figcaption>
        </figure>
      )}
    </div>
  );
}
