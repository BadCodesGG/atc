# End-to-end suite

Playwright Test (`@playwright/test`) against a local production build. Local only: no GitHub Actions runs it.

## Lanes

| Lane | Project | Browser | Data | Runs |
| --- | --- | --- | --- | --- |
| sw | `sw` | Chrome, headless, SwiftShader | fixtures and stubs | every spec not tagged `@gpu-only` or `@live` |
| gpu | `gpu` | Chrome, headed (opens windows), this PC's GPU, motion on, no `fps=hold` | fixtures and stubs | specs tagged `@gpu` (also run on sw) or `@gpu-only` |
| live | `live` | Chrome, headless, SwiftShader | the real feed, no fixture | specs tagged `@live`, invariants only, no test retries |
| gpu-live | `gpu-live` | Chrome, headed, this PC's GPU, no `fps=hold` | the real feed, no fixture | specs tagged `@gpu-live` (an arrival into ATL followed in every camera; prints NOT TESTED and skips when none is descending just then) |

The live feed's lanes (live, gpu-live) never retry a test, so a real regression is red at once. What they retry is
one read: an `/api/*` answer of 502 or 503 (the server's upstream down for a moment) is asked again, up to three
tries eight seconds apart (longer than the server remembers a failure), before the page sees it (`upstreamRetry` in `support/test.ts`); each repeat is noted on the
test as an "upstream retry" annotation. A feed that stays down past that reaches the page and fails the test.

The gpu and gpu-live lanes fail a test before it starts when the page's WebGL renderer is SwiftShader or another software one.
Every lane refuses a Chrome older than the CVE-patched build (`scripts/lib/chrome.mjs`, in `support/global-setup.ts`).

## Commands

Build first, then run each through the load check from Git Bash (`run_in_background`: the wait plus the run can pass
ten minutes):

```sh
load-check.mjs -- npm run build
load-check.mjs -- npm run test:e2e          # sw
load-check.mjs -- npm run test:e2e:gpu      # gpu, one worker
load-check.mjs -- npm run test:e2e:live     # live
load-check.mjs -- npm run test:e2e:gpu-live # gpu-live, one worker
load-check.mjs -- npm run test:e2e:all      # the four, one after another
```

- `webServer` starts `next start` on `E2E_PORT` (3417), never reusing a server already there.
- `E2E_BASE_URL=http://localhost:3109` runs against a server already running instead (no `webServer`): how a spec is
  proved red on an older build (a `git worktree add` at that SHA, built, `next start`ed).
- `-- e2e/regressions` runs one folder; `-- e2e/chrome/back.spec.ts` one file.
- `E2E_WORKERS` sets the workers (2 by default).

## Layout

- `support/test.ts`: the `test` to import (`lane`, `app`, `consoleProblems`, `offlineMap`, `offlineWeather`, the gpu renderer check).
- `support/app.ts`: `AppPage`, the page object (DOM, role, aria and URL first), `poll`, `parseMapHash`.
- `support/fiber.ts`: the only file that reaches React's fiber (the map's camera, the journey, the Diorama's rig).
- `support/stubs.ts`: `/api/*` stubs by bare canonical path, the en-route flight, flat terrain tiles.
- `support/map-stubs.ts`: the map's third-party hosts (OpenFreeMap's tiles and glyphs, the USGS imagery, the terrain)
  made locally; `test.ts` answers every sw test's map from it (live and gpu keep the real hosts).
- `support/weather.ts`: `stubWeather` and `weatherFor`, a whole METAR for `/api/weather/<airport>`; `test.ts` answers every
  sw and gpu test's weather from it (a spec's own route on its page wins; live keeps the real feed).
- `support/layout-sweep.ts`: the phone sizes and Themes, and the in-page sweep of what of the chrome is off the
  screen, under another or under 44 px.
- `support/clock.ts`: `shiftWallClock` (Date only, time still running); Playwright's `page.clock` for stepping.
- `support/frames.ts`: `throttleFrames`, to drive the slow-frame fallback in any lane.
- `support/console.ts`: the clean-console rule and its allow-list (`scripts/lib/console.mjs`).
- `regressions/`: the gate, one spec per bug the owner met.
- `live/`: the live feed's invariants (live and gpu-live); `live/cameras.ts` rides every En-route camera and judges each.
- `support/base-map.ts`: what the World map's base map has drawn (features counted against `MIN_FEATURES`).

## Adding a journey spec

1. Put it in `e2e/<area>/<journey>.spec.ts` and import `{ test, expect }` from `../support/test`.
2. Tag the describe: `@gpu` to run on sw and gpu (anything with a 3D camera, the globe or motion), `@gpu-only` for
   what SwiftShader cannot show, `@live` for the live lane, `@gpu-live` for the real GPU on the live feed.
3. Open the page with `app.open(query, { hash })`: it adds `fps=hold` on sw and live and never on gpu. Pass
   `{ hold: false }` to test the fallback, or call `throttleFrames(page, 8)` before `open`.
4. Assert on the DOM, roles, aria and the URL; reach the map's or journey's state only through `fiber.ts`. Never
   `page.waitForFunction` with a string (the CSP has no `unsafe-eval`): use `poll`, `expect.poll` or a locator.
5. Read every precondition the assertion depends on (where the flight is, which airport is on show) and assert it,
   so a red says which part failed. Use `expect.soft` for independent checks of one state.
6. No fixed sleeps: wait for the state the next assertion reads (a locator assertion, `expect.poll`, `poll`). Keep
   `page.waitForTimeout` only where the test measures time passing (a window in which nothing may happen, a frame
   count over a span), with a one-line comment saying so.
