import { clientError, NO_STORE, redirectToCanonical } from "@/lib/api-response";
import { readHex } from "@/lib/hex";
import { photoSource } from "@/lib/photo-source";

/**
 * An aircraft's photo by its ICAO address, read from Planespotters by the server (photo-source.ts; the terms
 * in aircraft-photo.ts): the browser cannot ask the API itself, which answers no page of another origin. The
 * hex comes from the request, so only six hex digits pass (`readHex`) before any URL is built, and only the
 * lower-case address is answered (any other spelling is a permanent redirect to it, as /api/hex does), so the
 * CDN holds one entry per aircraft.
 *
 * The answer is `{ photo }`: the five fields the card shows (image, size, page, photographer), the URLs as the
 * API gave them, or null for none. The browser keeps it an hour and the CDN six (and an hour stale while it
 * refreshes), within the 24 hours the terms allow. When the API refuses or fails, or the server's cap on new
 * aircraft is spent, the answer is `{ photo: null, unavailable: true }`, a 200 so the page logs no error for
 * a picture that is only decoration, held a minute (the cap's not at all) so it is asked again soon.
 */

const CACHE = "public, max-age=3600, s-maxage=21600, stale-while-revalidate=3600";
const UNAVAILABLE_CACHE = "public, s-maxage=60";

export async function GET(req: Request, ctx: RouteContext<"/api/photo/[hex]">) {
  const hex = readHex((await ctx.params).hex);
  if (!hex) return clientError("not an ICAO hex address");
  const redirect = redirectToCanonical(req, `/api/photo/${hex}`);
  if (redirect) return redirect;
  const read = await photoSource.read(hex);
  if (read.kind === "answer") return Response.json({ photo: read.photo }, { headers: { "Cache-Control": CACHE } });
  if (read.kind === "busy") return Response.json({ photo: null, unavailable: true }, { headers: { "Cache-Control": NO_STORE, "Retry-After": String(read.retryAfterS) } });
  return Response.json({ photo: null, unavailable: true }, { headers: { "Cache-Control": UNAVAILABLE_CACHE } });
}
