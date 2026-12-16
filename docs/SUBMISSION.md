# Submission notes

Check https://ultra-fast-buildathon.fireworks.ai/ and https://ultra-fast-buildathon.fireworks.ai/rules before submitting. The cutoff observed on 14 Dec was 21 Dec 2026 at 07:59 UTC (1:29 PM IST). Use the official page if it has changed.

## Description (draft)

PlayDiff is a developer tool for ambiguous features. You give it a requirement and two implementations that pass your existing tests. It searches short user interactions breadth-first and plays the first one where their visible results differ, in sync. You pick A, B or Neither and show the right outcome directly on the canvas. PlayDiff turns that into a test, finds an implementation in a small checked policy language that passes it, and exports a patch. Verification runs the patch in fresh copies: red before the repair, green after, red again on revert.

It ships four apps on one engine:

- Pitlane: shared-board Undo
- Cart: discount and tax
- Calendar: "this and future" meetings
- Excalidraw: a real upstream integration of an independently developed "Select similar" action, verified with the editor's own tests in fresh checkouts

## Built this week

Everything in this repository was written from 14 Dec 2026. The only third-party content is the npm dependencies and three unmodified Excalidraw source files (MIT) in `integrations/excalidraw/base/`.

## Fields to confirm (do not guess)

- [ ] Track
- [ ] Model field: the app requests `auto`. Fill in the actual model only from observed provenance.
- [ ] Team / registered builder account names
- [ ] Public repository URL
- [ ] Hosted demo URL, if any

## Public repository checklist

- [ ] `npm ci && npm run verify:offline` passes on a fresh clone
- [ ] No keys anywhere: `git grep -nI -E "fw_[A-Za-z0-9]{10,}|FIREWORKS_API_KEY=.+"` returns nothing
- [ ] `artifacts/` contains the committed evidence (benchmark, verify-export, excalidraw evidence, eval, screenshots)
- [ ] README limitations match the current `docs/EVIDENCE.md`

## Real-input demo and judging access

- [ ] Opening the site leads straight to the workbench with no login
- [ ] The local example works with the server offline (static build) or online
- [ ] The Live Nexus option is disabled unless the server has a key, and the mode pill is always visible
- [ ] Blind challenge: paste a trace, edit the starting state, change the seed

## Private usage proof (per builder, not in the public repo)

- [ ] Redacted Fireworks dashboard screenshot showing models, usage or spend when visible
- [ ] Estimated savings, if any, with how they were estimated
- [ ] Short note on what Nexus contributed (currently none recorded; see `NEXUS_BUILD_LOG.md`)

## Release snapshot procedure

1. `git status` is clean, and `npm ci && npm run verify:offline` passes.
2. `npx tsx integrations/excalidraw/verify.ts` passes. Record its timestamp from `artifacts/excalidraw/reverify.json`.
3. `git tag -a release-YYYYMMDD-HHMMZ -m "PlayDiff submission snapshot"`. Only the owner pushes tags.
4. Record the tag, commit SHA and UTC time here.

| Tag | Commit | UTC time |
|---|---|---|
| | | |
