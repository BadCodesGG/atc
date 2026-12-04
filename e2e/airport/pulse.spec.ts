import { expect, test } from "../support/test";

/**
 * J9, the Traffic pane's Pulse tab (chrome.tsx PulseNow) on `?fixture=sequence`, Atlanta's recorded sequence,
 * which plays movements through the path pulse: the runways in use with their queues, and this hour's
 * arrivals, departures and median taxi times, measured since a time on the airport's clock.
 */

test.describe("the Pulse tab", () => {
  test("shows the runways in use and this hour's figures, from the tab and by the keyboard", async ({ app, page }) => {
    test.setTimeout(180_000);
    await app.open("fixture=sequence");
    await app.waitForDiorama();
    const tabs = page.getByRole("tablist", { name: "Traffic" }).filter({ visible: true }).first();
    const pulseTab = tabs.getByRole("tab", { name: "Pulse" });
    await pulseTab.click();
    await expect(pulseTab, "the Pulse tab is selected").toHaveAttribute("aria-selected", "true");
    const pulse = page.locator("[data-pulse]").filter({ visible: true }).first();
    await expect(pulse, "the Pulse shows").toBeVisible({ timeout: 10_000 });

    // The sequence plays: wait until a runway has been seen in use.
    const runways = pulse.getByRole("list", { name: "Runways in use" }).locator("li");
    await expect.poll(async () => runways.locator("strong").count(), { message: "a runway is seen in use as the sequence plays", timeout: 120_000 }).toBeGreaterThan(0);
    const named = await runways.locator("strong").allInnerTexts();
    expect.soft(named.filter((r) => !/^\d{1,2}[LRC]?$/.test(r)), `each runway is named as on the field (${named.join(", ")})`).toEqual([]);
    const roles = await runways.locator("span.truncate").allInnerTexts();
    expect.soft(roles.filter((r) => !/Arrivals|Departures/.test(r)), `each runway says what it is used for (${roles.join(" | ")})`).toEqual([]);

    const hour = pulse.locator("dl[aria-label='This hour']");
    expect.soft(await hour.locator("dt").allInnerTexts(), "this hour's four figures").toEqual(["Arrivals", "Departures", "Taxi out", "Taxi in"]);
    const values = await hour.locator("dd").allInnerTexts();
    expect.soft(values.slice(0, 2).filter((v) => !/^\d+$/.test(v)), `arrivals and departures are counts (${values.join(", ")})`).toEqual([]);
    expect.soft(values.slice(2).filter((v) => !/^(—|\d+(\.\d+)?\s*(min|s|m)\b.*|\d+:\d\d)$/.test(v)), `taxi times are a duration or a dash (${values.join(", ")})`).toEqual([]);
    await expect.soft(pulse.locator("time"), "measured since a time on the airport's clock").toHaveText(/^\d{1,2}:\d\d/);

    // The tabs are a tablist: arrows move between them and the panel follows.
    await pulseTab.focus();
    await page.keyboard.press("ArrowRight");
    await expect.soft(tabs.getByRole("tab", { name: "Board" }), "ArrowRight moves to Board").toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowLeft");
    await expect.soft(pulseTab, "ArrowLeft back to Pulse").toHaveAttribute("aria-selected", "true");
    await expect.soft(pulse, "the Pulse shows again").toBeVisible();
  });
});
