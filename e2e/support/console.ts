import type { Page } from "@playwright/test";
import { isConsoleProblem } from "../../scripts/lib/console.mjs";

/**
 * The clean-console rule, with the smokes' own allow-list (scripts/lib/console.mjs): only two messages from
 * Chrome's own GL driver are let through; any other error or warning, and any uncaught page error, counts.
 */

/** Records the page's console problems and uncaught errors from now on; the list fills as they come. */
export function watchConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (isConsoleProblem(m)) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${String(e)}`));
  return problems;
}
