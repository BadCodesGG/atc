import type { Page } from "@playwright/test";

/**
 * Answers every /api/weather/<airport> with a steady wind from `directionDeg`, so a spec whose flight's route ends
 * ask for their weather never reaches the real METAR feed: one with nothing to give answers 502, and that reaches
 * the console.
 */
export async function stubWeather(page: Page, directionDeg: number): Promise<void> {
  await page.route(
    (url) => url.pathname.startsWith("/api/weather/"),
    (route) => {
      const airport = new URL(route.request().url()).pathname.split("/").pop() ?? "";
      return route.fulfill({ json: { station: `K${airport.toUpperCase()}`, raw: "", wind: { directionDeg, speedKt: 8, gustKt: null, variable: false, range: null } } });
    },
  );
}
