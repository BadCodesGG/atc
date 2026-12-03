import { poll } from "../support/app";
import { dioramaNear, type MapState } from "../support/fiber";
import { CALLSIGN as STUB_CALLSIGN, flatTerrainTiles, stubEnRouteFlight } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * The owner's bug (fixed in 9355d9c, d2ef366): a 3D camera picked on a flight minutes from landing drew only
 * the flat map. The share was held at 0 inside the destination's Handover band (its outer edge, bandOf's far)
 * and eased in only from 2.5 times that, so for the last stretch into an airport the chips and the address
 * changed but the view never did. Now a 3D camera holds until the Journey's own shot is inside the band's inner
 * edge, where the Diorama covers the map.
 *
 * On `?fixture=journey` (Atlanta to Charlotte, DAL1947), played at full pace to 30 km short of Charlotte and
 * then slowed to a crawl, so the Journey's shot sits between the band's two edges (where the old share was 0)
 * for the whole test. The precondition is read, not assumed: every judgement checks the shot is still there.
 */

const CALLSIGN = "DAL1947";
/** Sample 2140 of the recording: 30 km short of Charlotte, at 6,000 ft, the Journey's shot about 42.5 km back. */
const SLOW_FROM = 2140;
/** The pace from there: a few recorded seconds a minute, so the shot takes many minutes to reach the band's inner edge. */
const CRAWL = 0.02;
/** The band's outer edge (atc-app.tsx bandOf: its farthest view times 3.2, at most 55 km, at least 1.5 times it). */
const bandFar = (near: number) => Math.max(near * 1.5, Math.min(near * 3.2, 55_000));

/** The En-route cameras: their id, button label, and whether the view tilts past 60 degrees (Top looks down). */
const CAMERAS = [
  { id: "chase", label: "Chase", tilted: true },
  { id: "cockpit", label: "Cockpit", tilted: true },
  { id: "side", label: "Side", tilted: true },
  { id: "top", label: "Top", tilted: false },
] as const;

test.describe("a 3D camera on a flight arriving into a built airport @gpu", () => {
  test("Chase, Cockpit, Side and Top each switch the view inside the destination's Handover band", async ({ app, page }) => {
    test.setTimeout(15 * 60_000);
    await flatTerrainTiles(page);
    await app.open(`fixture=journey&flight=${CALLSIGN}&fixtureFrom=150&paceFrom=${SLOW_FROM}&pace=${CRAWL}`);
    await expect(app.selectedCard.locator("h2")).toHaveText(CALLSIGN, { timeout: 120_000 });
    await app.follow();
    await expect(page.locator("[data-journey]").first()).toBeAttached({ timeout: 30_000 });

    // Ridden out of Atlanta and across to Charlotte, whose Diorama the page switches to as the flight nears it,
    // until the Journey's shot is inside the band (short of its outer edge) and outside its inner edge.
    let near = 0;
    const inBand = (s: MapState) => s.stage === "map" && s.airport === "clt" && s.shotDistance !== null && near > 0 && s.shotDistance > near * 1.2 && s.shotDistance < bandFar(near) * 0.95;
    const read = async () => {
      const s = await app.map();
      if (s?.airport === "clt") near = (await dioramaNear(page)) ?? 0;
      return s;
    };
    await poll(read, (s) => !!s && inBand(s), { timeout: 8 * 60_000, every: 1_000, what: "the Journey's shot inside Charlotte's Handover band (stage map, Charlotte's Diorama on show)" });

    for (const camera of CAMERAS) {
      await app.enRouteCameras.getByRole("button", { name: camera.label, exact: true }).click();
      const s = await poll(read, (s) => !!s && s.camera === camera.id && s.source === "raster-dem" && s.terrain && (!camera.tilted || s.pitch > 60), {
        timeout: 30_000,
        what: `${camera.label} to switch the view: on, with terrain${camera.tilted ? " and the map tilted past 60 degrees" : ""}`,
      });
      expect(s && inBand(s), `still inside the band (${Math.round(near * 1.2)} to ${Math.round(bandFar(near) * 0.95)} m) as ${camera.label} is judged: ${JSON.stringify(s)}`).toBe(true);
      await expect(app.enRouteCameras.getByRole("button", { name: camera.label, exact: true })).toHaveAttribute("aria-pressed", "true");
    }

    // The address carries the camera, which a reload opens on (the next test).
    await expect.poll(() => new URL(page.url()).searchParams.get("follow"), { timeout: 10_000 }).toBe("top");
    expect(new URL(page.url()).searchParams.get("flight")).toBe(CALLSIGN);
  });

  test("an address with ?flight= and follow=cockpit lands in Cockpit", async ({ app, page }) => {
    // The journey fixture answers no lookup a Resume could make, so the smokes' en-route flight (JBU1897) is stubbed.
    await stubEnRouteFlight(page);
    await app.open(`fixture=1&flight=${STUB_CALLSIGN}&follow=cockpit`, { hash: "#map=9/33.7/-85.4" });
    await app.waitForMap();
    const s = await app.waitForMapState((s) => s.camera === "cockpit" && s.source === "raster-dem" && s.terrain && s.pitch > 60, { timeout: 120_000, what: "the page to resume the flight in Cockpit, with terrain and the map tilted past 60 degrees" });
    expect(s.stage).toBe("map");
    await expect(app.journeyCard).toHaveAttribute("aria-label", new RegExp(STUB_CALLSIGN));
    await expect(app.enRouteCameras.getByRole("button", { name: "Cockpit", exact: true })).toHaveAttribute("aria-pressed", "true");
  });
});
