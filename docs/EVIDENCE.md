# Evidence

Every number in this file comes from a command run in this repository. The raw outputs are in `artifacts/`. The results fall into three groups, kept apart below:

- **Reference checks**: an independent oracle against the production code
- **Local runs**: deterministic runs with no model involved
- **Live measurements**: none so far, because no key was available

## Environment

| | |
|---|---|
| OS | Windows (win32), PowerShell 5.1 |
| Node / npm | v26.14.0 / 11.21.3 |
| Browser | Playwright Chromium headless shell 160.0.8195.19 |
| PlayDiff deps | Pinned in `package.json` with `package-lock.json` (Vite 8.4.3, Vitest 5.1.2, TypeScript 5.9.3, React 19.3.1, Zod 4.6.7) |
| Excalidraw | https://github.com/excalidraw/excalidraw @ `3eeb6026bc7f25884491fbadc1941aaffe0ed104` (2026-12-13), MIT, pnpm 11.28.12, `pnpm-lock.yaml` sha256 `b434726a7c6a…` |

## 1. Reference checks (independent oracle)

`tests/reference/oracle.ts` imports nothing from `src/`. It enumerates every sequence of 1–4 edits over 4 choices, keeps the traces with at least one edit by You, appends one Undo by You, and applies global, snapshot and selective undo as described in the build prompt.

Command: `npm test`, which runs `tests/oracle.test.ts`.

| Edits before Undo | Solo | Two-actor | A≠B | All three distinct |
|---:|---:|---:|---:|---:|
| 1 | 2 | 0 | 0 | 0 |
| 2 | 4 | 8 | 4 | 2 |
| 3 | 8 | 48 | 20 | 10 |
| 4 | 16 | 224 | 96 | 48 |
| Total | 30 | 280 | 120 | 60 |

- The oracle and the production explorer (`npm run benchmark`, exhaustive mode, no pruning) produce identical tables. The explorer visited 650 nodes (340 edits, 310 probes) in about 128 ms.
- Per-trace agreement: for each of the 310 traces, the production interpreter's output for A, B and C equals the oracle's.
- The 30 solo traces become baseline tests. Their expectations are independent pre-final snapshots. All three policies pass all 30, and the three agree on every solo trace.
- Edge cases are tested: empty history (Undo is an illegal probe), no own edits (missing index means no-op), unknown actor, repeated assignments, two actors on the same property, a second object, and the same picture reached through different histories.
- Emitted TypeScript reducers match the interpreter on all 310 traces for 152 programs (47,120 comparisons).

## 2. Local runs

### Pitlane shortest disagreement

Command: `npm run benchmark`. Output: `artifacts/benchmark.json`.

- Candidates A (global) and B (snapshot). The first separating depth is 3 (2 edits + 1 Undo), after 98 nodes (84 edits, 14 probes) with 4 witnesses at that depth. Shortness is proven: no cut-short occurred and every shallower depth was fully evaluated.
- The CLI prints the first witness in alphabet order: You move right, Mira moves left, Undo. The studio features "You move right, Mira paints orange, Undo" from the same 4 witnesses. Both rank equal on length and entropy, and the studio prefers more distinct actors and fields. `tests/engine.test.ts` checks this choice.
- **Determinism:** the exhaustive semantic hash is `4d250d0974910b612b6b036830944ff79e69dd281717d7c75b49c6da3b9d7490`. It is identical across runs, and identical before and after a presentation-only change (the grammar of the action descriptions).
- Time to the disagreement in a fresh browser context: page load 491 ms, decision buttons enabled after 3,878 ms. That includes the 3-event animated replay at 0.8 s per event. The e2e test asserts under 15 s.

### Repair and export (Pitlane, Cart, Calendar)

Command: `npm run verify:export`. Output: `artifacts/verify-export.json`. **21 of 21 steps pass.**

| App | Decision | Red before repair | Green after | Red on revert |
|---|---|---|---|---|
| Pitlane | Neither → car left, paint orange | base (A) fails `car-07 position: expected {x:180} got {x:540}` | typecheck + 4 tests pass | fails on assertion |
| Pitlane | Keep A | patch adds the test only; passes on base | – | swapping in B fails on assertion |
| Cart | percent discount computed on the taxed total | fails | passes | fails |
| Calendar | keep hand-moved meetings | fails | passes | fails |

- Each step runs in a fresh temporary copy of the documented base, with `git init`, `git apply --check` and `git apply`, using the pinned TypeScript and Vitest.
- A failure counts as red only if `tsc` passes, the baseline tests pass, and the failure is an AssertionError.
- The exported files contain no imports from PlayDiff and no Fireworks references.
- The generated test hash is stable across regeneration: Pitlane test `tests/playdiff/decision-b8983a8ca8e0.test.ts`, sha256 `e80fe8fc4620…`.
- Local policy search found selective undo after trying 29 programs, in a few milliseconds, against 31 cases (1 decision + 30 baseline).
- An unsupported correction (car moved to (540, 220)) is reported as "No implementation found" after the bounded space is exhausted. It is never snapped to a known answer (browser test).
- Conflicting decisions: local repair returns no program, and the studio shows both values and requires an explicit supersede (unit and browser tests).

### Hardcoded impostors (negative controls)

- Pitlane: a constant "left and orange" reducer passes the opening frame and fails at least 2 of the 7 held-out variants (renamed actors, new object ID, mirrored, new colors, all at once, others first, unrelated edit). Version C passes all 7 (`tests/repair.test.ts` and the browser test).
- Excalidraw: a constant-ID selection passes the original scene and fails 7 of 8 held-out scenes, plus the "same scene, new IDs" variant. It passes only the empty-selection scene, where the expected selection is empty.

### Studio (browser)

- Command: `npm run test:e2e`. **14 of 14 pass.** The specs cover:
  - the opening flow with no console errors
  - Neither → test → repair → patch download
  - Keep A and Keep B
  - an unsupported correction
  - a conflicting decision with supersede
  - reload persistence
  - try-to-break, with the impostor failing
  - a blind challenge where everyone agrees ("agree", no disagreement manufactured)
  - a rejected tampered import
  - no horizontal overflow at 390 and 360 px
  - one spec each for Cart, Calendar and Excalidraw
- Screenshots in `artifacts/screenshots/`: 1440×900, 390×844, 360×800, a dark theme set, and each app. They were inspected manually during the build. Keyboard-only correction (arrow keys) is exercised by the browser tests. Reduced motion is honored through `prefers-reduced-motion`, which disables transitions and shortens autoplay. The reduced-motion path was not screenshot-tested.

### Excalidraw: real upstream integration

Command: `node --import tsx integrations/excalidraw/pipeline.ts --approve R,T --rule same-fill-and-outline --build --full`. Outputs: `artifacts/excalidraw/evidence.json`, `patches/`, `native/`.

| Status | Awarded | Evidence |
|---|---|---|
| Simulated | yes | Shortest separating scene at depth 2 (add a blue/red rectangle, run Select similar), 24 nodes. The richer five-shape example is A = R,F,T and B = R,S,T. |
| Observed in Excalidraw | yes | In fresh worktrees, the real `actionSelectSimilar` ran through `h.app.actionManager.executeAction`. Native `selectedElementIds` matched the adapter prediction and the compiled rule on 14 of 14 scenes for A, B and the repair. Document order was unchanged and the action was registered. |
| Native tests passed | yes | `selectSimilar.test.tsx` with `final.patch`: 6 passed, 0 failed |
| Fresh checkout verified | yes | Sequence `fail → fail → pass → fail` (below), plus `tsc` on the whole repo |

| Step (each in a fresh worktree of the pinned commit) | Result |
|---|---|
| A + native test | fail-assertion: 5 passed, 1 failed (`approved decision 67ab8b2019c7`) |
| B + native test | fail-assertion: 5 passed, 1 failed (same test) |
| final.patch (repair + test) | pass: 6 passed, 0 failed |
| final.patch with the rule reverted to A | fail-assertion: 5 passed, 1 failed |
| `pnpm test:typecheck` (tsc, whole repo) | pass, 46 s |
| upstream `selection.test.tsx` | 63 passed, 0 failed, 1 skipped (identical to the untouched baseline) |
| upstream `contextmenu.test.tsx` | 14 passed, 0 failed |
| `pnpm build:excalidraw` (production package build) | pass, 49 s |

- Repair: local policy search produced `select(where: and(sameAs(backgroundColor), sameAs(strokeColor)))` after 43 programs. It satisfies the decision and the 4 baseline scenes.
- Patches are generated with `git diff` against the pinned commit: candidate A, candidate B, the repair, the native test only, and final. The observer instrumentation is deleted before patching. A scan finds no PlayDiff or Fireworks references in any patch.
- An earlier run caught a real defect: the emitted rule's callback had an implicit `any`, and `tsc` and the package build failed. The rule template was fixed and the full pipeline rerun. The results above are from the rerun.
- Reproduce from artifacts only, with no model calls: `npx tsx integrations/excalidraw/verify.ts`. It fails on a stale base commit or on any artifact whose sha256 differs from `evidence.json`.

**Full upstream suite.** Results are in `artifacts/excalidraw/full-suite.json`, and the method is in `integrations/excalidraw/suite.ts` and `rerun.ts`:

| Tree | Passed | Failed | Skipped | Total |
|---|---:|---:|---:|---:|
| Clean baseline | 3227 | 11 | 48 | 3286 |
| final.patch | 3239 | 5 | 48 | 3292 (+6 new tests) |

- Every failure in both runs is a load timeout, either "still loading" from the upstream `render` helper or "Test timed out in 5000ms". The set of failing tests differs between runs.
- **Rerun in isolation:** all 16 test files that failed in either run were rerun on both trees, in fresh worktrees. All 16 pass on the baseline and all 16 pass with `final.patch`, with 0 failures (`rerunOfFailedFiles` in `full-suite.json`).
- **No failure is attributable to the patch, but a single fully green full-suite run was not achieved in this environment, so a full-suite pass is not claimed.**
- The pipeline's own `--full` run is marked invalid in `evidence.json`. It ran the suite after the revert step, which is why `selectSimilar.test.tsx` failed there. `pipeline.ts` has been fixed to restore the rule first; the fixed pipeline has not been rerun with `--full`.

**Rendered in the upstream app.** Command: `npx tsx integrations/excalidraw/render.ts`. Outputs: `artifacts/excalidraw/upstream-render.json` and `upstream-render.png`.

- The script applies `final.patch` to a fresh worktree and starts the upstream app's own Vite dev server (`excalidraw-app`). PlayDiff code is not loaded and no key is set.
- It builds the five-shape scene through the dev-mode `window.h` hook, selects R and runs `actionManager.actions.selectSimilar`.
- Result: the action is registered and the editor selects **R and T**. There were no page errors.
- This is a development build; the production package build is covered by `pnpm build:excalidraw` above.

## 3. Live measurements

None. `FIREWORKS_API_KEY` was not set, and `npm run smoke:live` printed `UNVERIFIED: FIREWORKS_API_KEY is not set in this environment. No live call was made.` The live client is covered offline with a mocked provider. That covers validation, rejection of unknown operators, dedupe, malformed-output retry, auth, quota, exhausted budget, cancellation, timeout, the repair-attempt cap and prompt contents (`tests/nexus.test.ts`, 7 tests).

The built client bundle contains the string `FIREWORKS_API_KEY` only inside a help message ("Live mode needs FIREWORKS_API_KEY on the server"). No key value appears anywhere in the repository, the build or the artifacts. The check is a `git grep` for `fw_…` and `FIREWORKS_API_KEY=<value>`.

## 4. Does the model have a job? (`npm run eval`)

Output: `artifacts/eval/eval.json`. The domain is Excalidraw Select similar. The 8 held-out scenes are seeded with seed 777 and withheld from synthesis.

| Requirement | Intended rule | Fixed A | Fixed B | Local search, no human | Direct Nexus | Full workflow (local + 1 demonstration) |
|---|---|---|---|---|---|---|
| "…same fill and outline…" | AND | 5/8 | 5/8 | 5/8 | not run | 8/8 |
| "…same fill or outline…" | OR | 5/8 | 5/8 | 5/8 | not run | 8/8 |
| AND paraphrase | AND | 5/8 | 5/8 | 5/8 | not run | 8/8 |
| OR paraphrase | OR | 5/8 | 5/8 | 5/8 | not run | 8/8 |
| "…look like this one." (ambiguous) | AND, confirmed afterwards | 5/8 | 5/8 | 5/8 | not run | 8/8 |
| "…same size…" | unsupported | wrong | wrong | wrong | not run | abstained (1/1) |

- Read honestly, the fixed pair and local search ignore the wording, so the "and" and "or" requirements get identical results. Every correct answer in the right-hand column comes from the human demonstration plus deterministic search. **No result here can be credited to a model.** The direct-Nexus column needs a key.
- The demonstration is simulated in the script from the stated intent and disclosed as such. The "same size" abstention is also scripted, because the editor offers no control to demonstrate size.
- With a key, the same script runs one direct proposal per requirement, with the same text and public schema, and records model, timing and held-out score.
- Time to the first actionable disagreement in this domain is about 5 ms. The model call count is 0.

## 5. Adversarial review

| Check | Result |
|---|---|
| Change a policy's event selector; the search results must change | pass (`tests/engine.test.ts`) |
| Remove the model provider | All local flows, tests and exports still work. Free-text interpretation is the capability that disappears: live mode is disabled and the eval's direct-Nexus column is empty. |
| A requirement where all candidates agree | The search exhausts 650 nodes and reports "No difference found within these bounds" (unit test). A pasted agreeing trace says "agree" (browser test). |
| A conflicting decision | Not silently rewritten: repair returns no program, and the UI requires an explicit supersede that keeps both revisions |
| A known bad reducer fails for the intended reason | Pitlane, Cart, Calendar and Excalidraw red steps all require an AssertionError with a passing typecheck |
| Rerun the benchmark after a presentation-only change | Semantic hash unchanged |

## 6. Rerun on macOS after the hardening pass (18 Dec 2026)

Sections 1–5 record the initial build on Windows. After the hardening pass, the following was run on macOS with Node 26.3.0:

| Check | Result |
|---|---|
| `npm run verify:offline` | all 7 gates pass: 177 unit tests, `verify:export` 21 of 21, 26 of 26 browser tests |
| `npm ci --omit=dev` then `npm start` on a built tree | serves `/` and `/api/status` |
| Exported Pitlane, Cart and Calendar patches and decisions | byte-identical to the committed artifacts |
| Excalidraw native test emitted for the recorded decision | sha256 equals `nativeTest.sha256` in `evidence.json` (`tests/emit-safety.test.ts`) |
| Live mode, all four apps, against a local mock OpenAI-compatible server | propose and repair complete in the browser |

The Excalidraw pipeline was not rerun, and no call to Fireworks was made.

## Not verified

- A live Nexus round trip, and any Nexus-assisted development
- The Excalidraw full-suite pass (flaky load timeouts in this environment; see above)
- External developer validation (`docs/VALIDATION.md`)
- A cold start from a fresh clone on another machine. This build's checks ran in the working copy; `verify:export` and the Excalidraw pipeline do use fresh copies of the bases.
