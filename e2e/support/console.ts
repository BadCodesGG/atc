import type { ConsoleMessage, Page } from "@playwright/test";

/**
 * The clean-console rule, with the same allow-list as scripts/smoke.mjs (copied, not imported: importing
 * smoke.mjs runs it). Only these two messages from Chrome's own GL driver are let through; any other error or
 * warning, and any uncaught page error, counts.
 */

/**
 * Chrome's own note that the software GPU stalled ("[.WebGL-0x…]GL Driver Message (OpenGL, Performance,
 * …): GPU stall due to ReadPixels"): it comes from the driver on a canvas screenshot, not from the page.
 */
const GL_DRIVER_NOTE = /^\[\.WebGL-0x[0-9a-f]+\]GL Driver Message \(OpenGL, Performance, /;

/** A blit SwiftShader rejects now and then (scripts/smoke.mjs GL_BLIT_FEEDBACK has the history): only this exact message. */
const GL_BLIT_FEEDBACK = /^\[\.WebGL-0x[0-9a-f]+\] GL_INVALID_OPERATION: glBlitFramebuffer: Blit feedback loop: the read and draw framebuffers are the same\.$/;

/** A console message that counts against a clean console: an error or a warning, but for the driver's notes above. */
export const isConsoleProblem = (m: ConsoleMessage): boolean => (m.type() === "error" || m.type() === "warning") && !GL_DRIVER_NOTE.test(m.text()) && !GL_BLIT_FEEDBACK.test(m.text());

/** Records the page's console problems and uncaught errors from now on; the list fills as they come. */
export function watchConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (isConsoleProblem(m)) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${String(e)}`));
  return problems;
}
