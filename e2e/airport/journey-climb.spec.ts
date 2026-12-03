import { truthy } from "../support/fiber";
import { expect, test } from "../support/test";
import { notes, recorder } from "./smoke-helpers";

/**
 * Gate to gate, on `?fixture=journey`, ported from scripts/smoke.mjs (as it was at ee508ba) lines 1050-1081: a recorded Atlanta to Charlotte
 * flight, played compressed, through the live code. Follow on the flight turns its route line into the journey's
 * progress, and once it has climbed out of the Diorama the map takes the camera and the journey's own card goes with
 * it. Alerts on (the recorder), to see the live path (the poll, not a script) tell of the followed flight. The
 * smoke's "console stays clean" is the `consoleProblems` fixture's list, asserted under its name.
 */

// The smoke's library default: an action on a control that never comes fails in 30 s, not at the test's timeout.
test.use({ actionTimeout: 30_000 });

test.describe("gate to gate on the journey fixture", () => {
  test("Follow shows the journey, the climb hands the camera to the map, the takeoff is told once", async ({ app, page, consoleProblems }) => {
    // The climb out alone may take four minutes on a software GPU.
    test.setTimeout(360_000);
    await page.addInitScript(recorder("granted", true));
    // From 90 s in the flight is still taxiing: at 150 s it is already on its takeoff roll, and on a busy machine
    // Follow could land after the takeoff was confirmed, when there is nothing left to tell.
    await app.open("fixture=journey&flight=DAL1947&fixtureFrom=90");
    const card = page.locator("section[aria-label^='Selected flight']");
    // The smoke went on to press Follow regardless; with no card there is nothing to press, so it is held here.
    await expect(card.locator("h2"), "the card opens on DAL1947").toHaveText("DAL1947", { timeout: 60_000 });
    await card.getByRole("button", { name: "Follow this flight" }).last().click();
    const journey = card.locator("[data-journey]");
    await journey.first().waitFor({ timeout: 10_000 }).catch(() => {});
    const text = (await journey.first().innerText({ timeout: 5_000 }).catch(() => "")).replace(/\s+/g, " ");
    {
      const name = "following a flight leaving ATL shows its journey: both ends and the distance left";
      expect.soft(text, name).toMatch(/ATL.*CLT/);
      expect.soft(text, name).toMatch(/NM to go/);
    }
    await truthy(page, `!!document.querySelector("main[data-on-map]") && !!document.querySelector("section[aria-label^='Followed flight'] [data-journey]")`, 240_000);
    {
      const name = "climbing out, the map takes the camera and the journey's card goes with it";
      expect.soft(await page.locator("main").getAttribute("data-on-map"), name).not.toBeNull();
      expect.soft(await page.locator("section[aria-label^='Followed flight']").count(), name).toBe(1);
    }
    const told = await notes(page);
    expect.soft(told.filter((t) => t === "DAL1947 has taken off"), `alerts: the followed flight's takeoff is notified once, from the live poll (${JSON.stringify(told)})`).toHaveLength(1);
    expect.soft([...consoleProblems], "journey: console stays clean").toEqual([]);
  });
});
