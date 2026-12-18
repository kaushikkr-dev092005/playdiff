# Submission notes

Read on 18 Dec 2026 from https://ultra-fast-buildathon.fireworks.ai/rules , https://ultra-fast-buildathon.fireworks.ai/what-to-submit and the event home page. Read them again before submitting: the organizers have already changed the deadline once, and the official pages win over this file.

## Deadline

Submissions close **Sunday 20 Dec 2026, 8:59 PM PST**. That is **Monday 21 Dec, 04:59 UTC**, or **10:29 AM IST on 21 Dec**. The rules page marks this as an updated deadline. An earlier version of this file said 07:59 UTC; that is out of date.

The links in the entry must work and stay accessible through judging. Merging the hardening pull request into `master` is practical advice, so that judges see the current code.

## What must be in the entry

From the rules and the submission guide:

- [ ] **Project description**, up to 180 characters, covering the intended user, the problem and the approach (draft below)
- [ ] **Public GitHub repository**
- [ ] **Demo video** with a human speaker. AI-generated voiceovers make an entry ineligible. It has to cover:
  - the problem: who it is for and the task they struggle with today
  - the walkthrough: what was built, how it was designed, and how Fireworks Nexus was used with the coding agent and model option
  - a working demo: the project running on screen with a real input, showing what it does and the result
  - the sentence "My favorite feature about Fireworks Nexus is…", finished with an example from the build

  See `docs/DEMO.md`.
- [ ] **Every contributing builder listed**, each registered individually, together with the track, the **coding agent** and the Nexus model option
- [ ] **Per builder: two redacted screenshots from their own Nexus account** (Analytics → Usage, then Savings), and an explanation of how Nexus was used
- [ ] **Disclosure of material AI assistance** (required, see below)
- [ ] Each builder clicks "I'm ready to submit", then one builder submits the shared entry

Track and model option come from registration. Keep a timestamped copy of the entry.

Other rules that apply to the whole entry:

- The project must be new and started during the build week (from 14 Dec 2026).
- Use only code, models, libraries and data you have permission to use and share, and credit third-party contributions.
- Show a real run, save the evidence, and keep measured results apart from estimates. Fabricated usage, results or contributions may disqualify an entry.
- Builders must meet the registration conditions: report their country or region of residence, build from a location where Nexus and the chosen model option are permitted and available, get organizer approval, be 18 or over (or the local age of adulthood if higher), and register with the email they use or plan to use for Nexus.

## Project description (180 characters or fewer)

> For developers shipping ambiguous features: PlayDiff finds where two passing implementations disagree, you pick the right result, and it turns that into a test and a patch.

## Built this week

Everything in this repository was written from 14 Dec 2026. The only third-party content is the npm dependencies and three unmodified Excalidraw source files (MIT) in `integrations/excalidraw/base/`.

## AI assistance (required disclosure)

The rules allow AI coding assistants but require disclosure of material AI assistance.

- The README credits Kiro, an AI coding agent, for the original build. It was not routed through Nexus.
- The hardening pass, which is most of the commits on the hardening branch and pull request 1 on the original repository, was also done with an AI coding assistant, directed by the contributor who opened it.

Both belong in the README credits and in the entry. Be ready to explain the implementation.

## Longer description (draft)

PlayDiff is a developer tool for ambiguous features. You give it a requirement and two implementations that pass your existing tests. It searches short user interactions breadth-first and plays the first one where their visible results differ, in sync. You pick A, B or Neither and show the right outcome directly on the canvas. PlayDiff turns that into a test, finds an implementation in a small checked policy language that passes it, and exports a patch. Verification runs the patch in fresh copies: red before the repair, green after, red again on revert.

After a repair it also checks whether your tests pin the behavior down. If another rule passes every test but behaves differently, it shows the case where they split and lets you decide it.

It ships four apps on one engine:

- Pitlane: shared-board Undo
- Cart: discount and tax
- Calendar: "this and future" meetings
- Excalidraw: a real upstream integration of an independently developed "Select similar" action, verified with the editor's own tests in fresh checkouts

## Where Nexus stands

The rules require every project to demonstrate meaningful use of Fireworks Nexus and explain how it contributed. They say a project qualifies for prize consideration only if the organizers can verify Nexus use, and that signing up is not enough.

The pages describe that use mainly in terms of the coding agent: builders connect their coding agent to Nexus, and the video explains how Nexus was used with the coding agent and model option. They do not say whether a product that calls Nexus at runtime also counts.

What the repository can honestly say today:

- The original build did not use a coding agent connected to Nexus. See `NEXUS_BUILD_LOG.md`.
- The product can call Fireworks (model `auto`) in live mode for all four apps. This has only been tested against a local mock server. No call with a real key has been made, so it is **unverified**.

What is needed, and cannot be done from this repository alone:

- [ ] A registered Nexus account for each builder, and a coding agent connected to Nexus for any work done from now on
- [ ] A real run of `npm run smoke:live` and `npm run eval` with a key, recorded in `docs/EVIDENCE.md` only with what was observed
- [ ] The two usage screenshots from the account that did the work
- [ ] Confirmation from the organizers (their Discord is linked from the event page) of whether runtime use by the product counts

Do not describe Nexus use that did not happen.

## Fields to confirm (do not guess)

- [ ] Track
- [ ] Coding agent
- [ ] Model option chosen at registration. The app requests `auto`. Fill in the actual model only from observed provenance.
- [ ] Registered builder account names. The hardening branch has commits by two authors: the original build and the hardening pass. Each person who contributed needs to be registered and listed.
- [ ] Public repository URL
- [ ] Hosted demo URL, if any. The rules do not require one.
- [ ] AI disclosure wording in the README credits and in the entry

## Public repository checklist

- [ ] The hardening pull request is merged into `master`
- [ ] `npm ci && npm run verify:offline` passes on a fresh clone of `master`
- [ ] No keys anywhere: `git grep -nI -E "fw_[A-Za-z0-9]{10,}|FIREWORKS_API_KEY=[A-Za-z0-9_-]{8,}"` returns nothing
- [ ] `artifacts/` contains the committed evidence (benchmark, verify-export, excalidraw evidence, eval, screenshots)
- [ ] README limitations match the current `docs/EVIDENCE.md`

## Real-input demo and judging access

- [ ] Opening the site leads straight to the workbench with no login
- [ ] The local example works with the server offline (static build) or online
- [ ] The Live Nexus option is disabled unless the server has a key, and the mode pill is always visible
- [ ] Blind challenge: paste a trace, edit the starting state, change the seed

## Release snapshot procedure

1. `git status` is clean, and `npm ci && npm run verify:offline` passes.
2. `npx tsx integrations/excalidraw/verify.ts` passes. Record its timestamp from `artifacts/excalidraw/reverify.json`.
3. `git tag -a release-YYYYMMDD-HHMMZ -m "PlayDiff submission snapshot"`. Only the owner pushes tags.
4. Record the tag, commit SHA and UTC time here.

| Tag | Commit | UTC time |
|---|---|---|
| | | |
