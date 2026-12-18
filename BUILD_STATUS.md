# Build status

To resume: read this file, run `git status`, run `npm.cmd run verify:offline` (on Windows use `npm.cmd`, because `npm.ps1` is blocked) and continue at the first unchecked item. Run long Excalidraw jobs detached; each writes a log in `artifacts/excalidraw/`.

## Checkpoints
- [x] Engine, policy language, Pitlane adapter, independent oracle. The benchmark reproduces 30 / 280 / 120 / 60.
- [x] Pitlane: Neither → test → local repair → patch. Keep A and Keep B lock the decision. Conflicts need an explicit supersede.
- [x] Studio: replay, timeline, correction editors, assertion preview, history with import and export, try-to-break, blind challenge, inspector, mobile layout, dark theme.
- [x] Server and Nexus client, covered by offline tests with a mocked provider.
- [ ] **Live Nexus round trip: unverified (no `FIREWORKS_API_KEY`).** Next: `FIREWORKS_API_KEY=… npm run smoke:live`, then `npm run eval`.
- [x] Cart and Calendar: adapters, studio apps, example bases, export gates.
- [x] Excalidraw: doctor, native observation (14 of 14 scenes agree), repair, patches, `fail → fail → pass → fail`, tsc, package build, render in the upstream dev app, re-verify from artifacts.
- [ ] Excalidraw full suite: no single fully green run. Flaky load timeouts occur on both trees, and every failing file passes when rerun in isolation. A full-suite pass is not claimed.
- [x] SDK and CLI (`init`, `doctor`, `compare`, `verify`)
- [x] Docs
- [ ] External validation: pending (`docs/VALIDATION.md`)
- [ ] Commit: not done, because no instruction to commit was given

## Tests last run
18 Dec 2026, macOS, Node 26.3.0:

- `npm run verify:offline`: format, tsc, 177 unit tests, benchmark, `verify:export` 21 of 21, build, 26 of 26 e2e

Earlier, on Windows during the initial build:

- `integrations/excalidraw/verify.ts`: fail → fail → pass → fail

## Next action
Get a Fireworks key on the server, then run `smoke:live` and `eval`, and record the results in `docs/EVIDENCE.md`. Connect the coding agent to Nexus before more development work, if that should count as Nexus-assisted.
