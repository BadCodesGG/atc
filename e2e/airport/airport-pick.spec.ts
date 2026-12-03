import { metresBetween } from "../support/app";
import { GLOBE } from "../support/fiber";
import { expect, test } from "../support/test";

/**
 * Ports scripts/smoke-airport-pick.mjs (deleted in d686c9d): the header's airport picker with motion on. From Atlanta's Diorama, a pick
 * flies the map to the airport picked and lands there; sampled every 100 ms, the header never reads ATL again on
 * the way. Atlanta to Butler (BTP) and to Los Angeles (LAX) with the mouse, and Atlanta to BTP with the keyboard.
 *
 * The bug it holds: the landing guard read the camera still low over Atlanta as "coming down on another airport"
 * and switched back to it, and each Diorama's first frame set the map's padding, a jumpTo that stopped the flight.
 * Under reduced motion the flight is a jump, and on software GL the first frame comes too late to catch the camera
 * low over Atlanta: so this is the gpu lane's alone (@gpu-only: motion on, no fps=hold, the GPU checked by the
 * suite's renderer fixture, which stands in for the smoke's own "runs on the GPU" check).
 */

/** How long a pick has to land, ms: the flights are 2.5 s each. */
const PICK_MS = 30_000;
/** How near the map's centre must be to the airport picked, metres. */
const NEAR_M = 5_000;
const AIRPORT: Record<string, { lat: number; lon: number }> = { btp: { lat: 40.7769, lon: -79.9497 }, lax: { lat: 33.9425, lon: -118.4081 } };

interface Sample {
  header: string | null;
  url: string | null;
  centre: { lat: number; lon: number } | null;
  diorama: boolean;
}

/** The header's airport, the address's, the map's centre and whether the Diorama is what shows. */
const SAMPLE = `(() => {
  const button = document.querySelector('button[aria-haspopup="listbox"]');
  const g = ${GLOBE};
  const c = g && g.map.getCenter();
  return {
    header: button ? button.getAttribute("aria-label").split(",")[0].toLowerCase() : null,
    url: new URL(location.href).searchParams.get("airport"),
    centre: c ? { lat: c.lat, lon: c.lng } : null,
    diorama: !document.querySelector("main").hasAttribute("data-on-map"),
  };
})()`;

test.describe("the airport picker with motion on @gpu-only", () => {
  test.use({ reducedMotion: "no-preference" });

  for (const [to, how] of [
    ["btp", "mouse"],
    ["lax", "mouse"],
    ["btp", "keyboard"],
  ] as const) {
    test(`ATL to ${to.toUpperCase()} by ${how}`, async ({ app, page, consoleProblems }) => {
      await app.open("airport=atl&fixture=1");
      await app.waitForDiorama();
      // The pick starts from Atlanta's Diorama drawn, as a reader's would.
      await app.drawn(page.getByRole("application").locator("canvas").first());
      if (how === "mouse") {
        await app.pickerButton.click();
        await page.getByRole("combobox", { name: /Search airports/ }).fill(to);
        const option = (await page.locator(".popover-panel [role=option]").first().boundingBox())!;
        await page.mouse.click(option.x + option.width / 2, option.y + option.height / 2);
      } else {
        await app.pickerButton.focus();
        await page.keyboard.press("Enter");
        await page.getByRole("combobox", { name: /Search airports/ }).waitFor({ timeout: 5_000 });
        await page.keyboard.type(to);
        await page.keyboard.press("Enter");
      }
      const t0 = Date.now();
      const headers: (string | null)[] = [];
      let s: Sample | null = null;
      let landed = false;
      const read = () => page.evaluate(SAMPLE).catch(() => null) as Promise<Sample | null>;
      while (Date.now() - t0 < PICK_MS) {
        s = await read();
        if (s) {
          if (headers.at(-1) !== s.header) headers.push(s.header);
          landed = s.header === to && s.url === to && !!s.centre && metresBetween(s.centre, AIRPORT[to]) <= NEAR_M && s.diorama;
          if (landed) break;
        }
        // Measures time: every header on the way is sampled, 100 ms apart, not only the one landed on.
        await page.waitForTimeout(100);
      }
      // Held a moment past landing, still sampled: the old bounce came a few frames after the switch.
      // Measures time: a 2 s window after landing in which the header must not go back.
      for (const end = Date.now() + 2_000; Date.now() < end; await page.waitForTimeout(100)) {
        const later = await read();
        if (later && headers.at(-1) !== later.header) headers.push(later.header);
      }
      const label = `airport pick (${how}, ATL to ${to.toUpperCase()}, 1440x900)`;
      expect.soft(
        { header: s?.header, url: s?.url, km: s?.centre ? Math.round(metresBetween(s.centre, AIRPORT[to]) / 100) / 10 : null, diorama: s?.diorama, landed },
        `${label}: lands within ${PICK_MS / 1000} s, header and address on ${to.toUpperCase()}, the map within ${NEAR_M / 1000} km of it, its Diorama shown`,
      ).toMatchObject({ header: to, url: to, diorama: true, landed: true });
      expect.soft(headers.slice(1), `${label}: the header never goes back to ATL`).not.toContain("atl");
      expect.soft(consoleProblems, `${label}: console stays clean`).toEqual([]);
    });
  }
});
