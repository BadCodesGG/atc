/**
 * The clean-console rule the e2e suite uses (e2e/support/console.ts): which console messages count against a page.
 */

/**
 * Chrome's own note that the software GPU stalled ("[.WebGL-0x…]GL Driver Message (OpenGL, Performance,
 * …): GPU stall due to ReadPixels"): it comes from the driver on a canvas screenshot, not from the page.
 */
const GL_DRIVER_NOTE = /^\[\.WebGL-0x[0-9a-f]+\]GL Driver Message \(OpenGL, Performance, /;

/**
 * A blit the software GPU (ANGLE on SwiftShader, Chrome 158.0.8127.38, November 2026) rejects now and then:
 * "[.WebGL-0x…] GL_INVALID_OPERATION: glBlitFramebuffer: Blit feedback loop: the read and draw framebuffers
 * are the same.", reported as a warning. It is rare and predates the en-route work: once in a full run
 * on ticket/23, once in 10 loops of the share steps on origin/main (on the DFW Diorama), none in 10 such loops
 * on ticket/23. A probe on the page's own blitFramebuffer (three.js's MSAA resolve, 20 to 25 a page) found
 * the read and draw bindings the same, or a GL error after the blit, in none of 70 loops; the message never
 * came while the probe was in, so the blit is attributed to Chrome, not proven to be Chrome's. Only this
 * exact message is let through; any other GL error still counts.
 */
const GL_BLIT_FEEDBACK = /^\[\.WebGL-0x[0-9a-f]+\] GL_INVALID_OPERATION: glBlitFramebuffer: Blit feedback loop: the read and draw framebuffers are the same\.$/;

/**
 * A console message that counts against a clean console: an error or a warning, but for the driver's performance notes and the blit message above.
 *
 * @param {import("playwright").ConsoleMessage} m
 * @returns {boolean}
 */
export const isConsoleProblem = (m) => (m.type() === "error" || m.type() === "warning") && !GL_DRIVER_NOTE.test(m.text()) && !GL_BLIT_FEEDBACK.test(m.text());
