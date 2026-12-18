# PlayDiff

PlayDiff finds the shortest interaction where two implementations that both pass your existing tests give different visible results. It plays that interaction side by side, lets you pick A, B or **Neither** and show what should happen, and turns your answer into a test and a patch.

> I asked for Undo. Two versions passed every test we had. Watch what happens to Mira's paint.

![After a repair, PlayDiff finds a second rule that passes the same tests but behaves differently, and asks you to decide that case](artifacts/screenshots/ambiguity-panel.png)

After a repair, PlayDiff checks whether your tests pin the behavior down. Here they don't. Another rule passes every test but behaves differently after this sequence: you move the car right, Mira moves it left, you press Undo. You decide that case too.

## Start

Requires Node.js 22.12 or newer.

```sh
npm ci
npm run dev        # http://localhost:5173 (studio) + http://127.0.0.1:8787 (API)
```

On Windows PowerShell with restricted script execution, use `npm.cmd` instead of `npm`.

Browser tests need Chromium once: `npx playwright install chromium`.

## Run in production

```sh
npm ci
npm run build
npm ci --omit=dev   # optional: drop the build and test tooling
npm start           # http://127.0.0.1:8787
```

Set `HOST=0.0.0.0` to listen on all interfaces. The model-backed routes only answer to `localhost` by default, as protection against DNS rebinding. If you serve PlayDiff on a domain or a LAN address and want live mode there, list the host names in `PLAYDIFF_ALLOWED_HOSTS` (comma-separated, without `https://`).

## 30-second walkthrough

1. The page opens on Pitlane with blue car 07 on the left and the requirement "Add Undo to my shared design board." The mode label says **LOCAL**.
2. Press **Find the disagreement**. PlayDiff searches every short sequence of edits and one Undo, and stops at the first depth where the two versions differ: you move the car right, Mira paints it orange, you press Undo. Version A leaves the car right and blue. Version B puts it back left and blue. Both erase Mira's paint.
3. Press **Neither — show me**. Drag the orange car back to the left (or focus it and use the arrow keys, or tap the canvas). Keep both fields ticked and press **Turn this into a test**.
4. The new test runs against A and B unchanged. Both fail, with expected and observed values. Local policy search then finds Version C (undo only my latest edit). It replays from the same start: left and orange.
5. Below the result, PlayDiff checks whether your tests pin the behavior down. Here they do not: another rule passes all of them but, after you move the car right, Mira moves it left and you press Undo, it moves the car right again. Press **Decide this case** to settle it the same way, or carry on.
6. Press **Run the standard battery** under "Try to break my choice". It renames people and the car, swaps colors and mirrors left/right. Version C passes every row, and a hardcoded impostor fails.
7. **Download patch** gives a `git apply` patch for `examples/pitlane-app`, made of the reducer change and the generated Vitest file.

Other apps are in the app menu: **Excalidraw** (a real upstream editor, Select similar), **Cart** (discount and tax), **Calendar** (this and future meetings).

## What is supported

- Instrumented TypeScript applications that come with an adapter. PlayDiff does not analyze arbitrary repositories.
- Pitlane, Cart and Calendar are small example apps in `examples/`. Each has a clean base that patches apply to.
- Excalidraw, pinned at `3eeb6026bc7f25884491fbadc1941aaffe0ed104`, through `integrations/excalidraw`. The real editor action runs in disposable git worktrees of the pinned commit, using the upstream test harness (Vitest + jsdom). The studio canvas for Excalidraw is PlayDiff's model of the scene. The editor's own behavior comes from the pipeline run. See `docs/EVIDENCE.md`.
- Behavior is expressed in a small typed policy language per adapter. Models produce JSON programs in that language and never code.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Studio and API with hot reload |
| `npm run build` / `npm start` | Production build, served by the small Node server on port 8787 |
| `npm run check` | Prettier check, `tsc`, Vitest unit tests |
| `npm run benchmark` | Finite Undo experiment; prints JSON (table plus a witness with outcomes) |
| `npm run test:e2e` | Playwright browser tests (builds first) |
| `npm run verify:export` | Applies exported patches in fresh temporary copies: red before repair, green after, red on revert (Pitlane, Cart, Calendar) |
| `npm run verify:offline` | Runs formatting, types, unit tests, benchmark, export verification, build and browser tests without a key (tested on macOS; CI runs it on Linux) |
| `npm run smoke:live` | Opt-in live Fireworks check of all four apps, at most 8 calls. Writes a report with provenance and token totals summed over every call, as the provider reported them, and never the key (needs `FIREWORKS_API_KEY`) |
| `npm run eval` | Compares fixed candidates, local search, direct Nexus and the full workflow |
| `npm run playdiff -- doctor excalidraw` | Compatibility report for the external integration |
| `npx tsx integrations/excalidraw/pipeline.ts --approve R,T --rule same-fill-and-outline [--build] [--full]` | Excalidraw compare + verify in fresh checkouts |
| `npx tsx integrations/excalidraw/verify.ts` | Re-verifies saved Excalidraw artifacts with no model calls |

## Live Nexus

The live mode is optional and available in all four apps. The server reads `FIREWORKS_API_KEY` from its environment and calls `https://api.fireworks.ai/inference/v1` with model `auto` (override with `PLAYDIFF_MODEL`). The key never reaches the browser. Other limits are set with `PLAYDIFF_MAX_CALLS` (default 40 per process), `PLAYDIFF_RATE_PER_MIN` (default 6 per IP), `PLAYDIFF_TIMEOUT_MS` and `PORT`. Repairs are also capped at 2 requests per decision, per IP, every 10 minutes.

```sh
FIREWORKS_API_KEY=... npm run dev     # then pick "Live Nexus" in the mode menu
FIREWORKS_API_KEY=... npm run smoke:live
```

**Status in this build: live mode is unverified.** No key was available in the build environment, so no live call has been made. The client, prompts, validation, budgets and failure handling are covered by offline tests with a mocked provider (`tests/nexus.test.ts`).

## Results

The numbers below come from commands run during the build. Details are in `docs/EVIDENCE.md`.

- The production explorer reproduces the reference table (30 solo, 280 two-actor, 120 A≠B, 60 all distinct) and agrees per trace with an independent oracle.
- The shortest Pitlane disagreement is 3 events (2 edits + Undo), found after 98 explored traces. Shortness is proven by breadth-first completion of the shorter depths.
- `verify:export` passes 21 of 21 steps across Pitlane, Cart and Calendar.
- Excalidraw: see the `fail → fail → pass → fail` sequence and the upstream test counts in `docs/EVIDENCE.md`.

## Limitations

- Live Nexus generation is unverified (no key). The local mode never uses a model.
- Excalidraw "Select similar" is an independently developed feature experiment. It is not an upstream feature, a confirmed bug or anything Excalidraw maintainers have approved. It has no menu entry or shortcut, and it supports only solid, opaque, ungrouped rectangles.
- The Excalidraw view in the studio is a simulation. The real editor runs only in the local pipeline (jsdom with the upstream test harness), never in the hosted page.
- Calendar is UTC only, with one weekly series. It has no time zones and no daylight saving.
- Cart pricing rules are illustrative product policies.
- The coding agent used for this build was not connected to Fireworks Nexus. See `NEXUS_BUILD_LOG.md`.
- External developer validation is pending. See `docs/VALIDATION.md`.

## Credits and AI assistance

- Excalidraw is © 2020 Excalidraw, MIT License: https://github.com/excalidraw/excalidraw. PlayDiff ships three unmodified upstream files from the pinned commit in `integrations/excalidraw/base/` so the browser can build patches.
- The race car, the interface and all other code were written for this project.
- AI assistance: this repository was written with an AI coding agent (Kiro) directed by the builder. The agent's model was not routed through Fireworks Nexus.
- The later hardening pass (pull request 1: server and studio fixes, validation of imported decisions, the ambiguity check, and the submission notes and demo script) was also written with an AI coding assistant, directed by Praveen Kumar Pranjal. It was not routed through Fireworks Nexus either.
