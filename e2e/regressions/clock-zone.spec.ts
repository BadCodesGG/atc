import recording from "../../src/lib/__fixtures__/adsblol_atl.json" with { type: "json" };
import { shiftWallClock } from "../support/clock";
import { expect, test } from "../support/test";

/**
 * The owner's bug (fixed in 14f11fd): on the World map the TimeBar's clock followed whichever airport was last
 * on show, so a map over Pittsburgh read Atlanta's (or Anchorage's) zone. Owner decision, 2026-12-02: the map
 * shows the reader's own local time and zone, titled "Your local time"; a Diorama keeps the airport's.
 *
 * The device is in Europe/London on a winter day (GMT is London's zone only in winter), its wall clock moved
 * there with the time still running. The Diorama is the frozen fixture's, so its zone is Atlanta's at the
 * moment that recording was made, worked out here rather than written in.
 */

/** A winter afternoon: London is on GMT. */
const WINTER = "2027-01-15T15:00:00Z";
/** Atlanta's zone abbreviation at the fixture's frozen moment, as the app's zoneAbbreviation reads it (en-US, short). */
const ATL_ZONE = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "short" }).formatToParts(new Date(recording.now)).find((p) => p.type === "timeZoneName")!.value;

test.use({ timezoneId: "Europe/London" });

test.describe("the TimeBar's clock: the reader's time on the map, the airport's in a Diorama @gpu", () => {
  test.beforeEach(async ({ page }) => {
    await shiftWallClock(page, WINTER);
  });

  test("the map over Pittsburgh shows the reader's own time, GMT", async ({ app }) => {
    await app.open("fixture=1", { hash: "#map=8/40.7/-80.1" });
    await app.waitForMap();
    await expect(app.clock).toHaveAttribute("title", "Your local time (GMT)");
    await expect(app.clock).toContainText("GMT");
    await expect(app.clock).toContainText(/^1[45]:\d\d/);
  });

  test("Atlanta's Diorama shows the airport's zone, and zooming out to the map returns to GMT", async ({ app, page }) => {
    await app.open("fixture=1");
    await app.waitForDiorama();
    await expect(app.clock).toHaveAttribute("title", `Local time at the airport (${ATL_ZONE})`);
    await expect(app.clock).toContainText(ATL_ZONE);

    // Out past the Diorama's farthest view, to the map, with the view's own Zoom out.
    const zoomOut = page.getByRole("group", { name: "Zoom" }).getByRole("button", { name: "Zoom out" });
    await expect(async () => {
      if (!(await app.onMap())) await zoomOut.click();
      expect(await app.onMap()).toBe(true);
    }).toPass({ timeout: 60_000, intervals: [500, 1_000] });
    await expect(app.clock).toHaveAttribute("title", "Your local time (GMT)");
    await expect(app.clock).toContainText("GMT");
  });
});
