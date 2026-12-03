import { launchChrome } from "../../scripts/lib/chrome.mjs";

/**
 * Before any lane runs: the installed Google Chrome is there and no older than the first build patched for
 * CVE-2026-118306 et al (scripts/lib/chrome.mjs, the one check the smokes make too). The suite runs only
 * Chrome's own channel, never Playwright's bundled Chromium.
 */
export default async function globalSetup(): Promise<void> {
  const browser = await launchChrome({ headless: true });
  await browser.close();
}
