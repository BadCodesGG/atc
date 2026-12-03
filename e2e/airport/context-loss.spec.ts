import { expect, test } from "../support/test";

/**
 * J20, WebGL context loss and restore on the Diorama: the GPU process resets, a driver update, a
 * tab the browser reclaims. The Diorama's canvas loses its context (WEBGL_lose_context), then gets it back: the
 * airport must draw again, with no uncaught error. Chrome's own GL warnings about the lost context are let through.
 */

test.use({ cleanConsole: false });

/** Chrome's and three.js's own words about the context, which the loss itself causes. */
const expected = (p: string) => /CONTEXT_LOST_WEBGL|context lost|Context Lost|WebGL context was lost|THREE\.WebGLRenderer: Context (Lost|Restored)/i.test(p);

test.describe("the Diorama's WebGL context @gpu", () => {
  test("lost and restored, the airport draws again", async ({ app, page, consoleProblems }) => {
    test.setTimeout(180_000);
    await app.open("fixture=1");
    await app.waitForDiorama();
    const canvas = page.getByRole("application").locator("canvas").first();
    const before = await app.drawn(canvas);
    expect(before, "the Diorama draws before the loss").toBeGreaterThan(0.05);

    const lost = await canvas.evaluate(async (c: HTMLCanvasElement) => {
      const gl = (c.getContext("webgl2") ?? c.getContext("webgl")) as WebGL2RenderingContext | null;
      const ext = gl?.getExtension("WEBGL_lose_context");
      if (!gl || !ext) return { ok: false, why: gl ? "no WEBGL_lose_context" : "no context" };
      (window as unknown as { __e2eLose: WEBGL_lose_context }).__e2eLose = ext;
      ext.loseContext();
      await new Promise((r) => setTimeout(r, 500));
      return { ok: gl.isContextLost(), why: "" };
    });
    expect(lost, "the context is lost").toEqual({ ok: true, why: "" });
    // Measures time: the context stays lost 1.5 s, as a GPU process reset leaves it, before it comes back.
    await page.waitForTimeout(1_500);
    await canvas.evaluate(() => (window as unknown as { __e2eLose: WEBGL_lose_context }).__e2eLose.restoreContext());

    await expect
      .poll(async () => app.detail(canvas), { message: "the airport draws again after the context is restored", timeout: 60_000, intervals: [2_000] })
      .toBeGreaterThan(0.05);
    // Still driven: a row selects its flight.
    await page.locator("#movements-list li button").first().click();
    await expect.soft(app.selectedCard, "a row still selects its flight").toBeVisible({ timeout: 10_000 });
    expect(consoleProblems.filter((p) => !expected(p)), "no console problem but the context's own").toEqual([]);
  });
});
