# Demo video script

The video is part of the entry. The rules on https://ultra-fast-buildathon.fireworks.ai/what-to-submit require a **human speaker**: you say the words yourself, in any language. AI-generated voiceovers make an entry ineligible. The pages read on 18 Dec 2026 give no length limit, file size or hosting method, so check them again before recording.

Everything in quotes below is a talking point, not a script to read out. Use your own words.

The video has four required parts, in this order:

| Part | What the rules ask for | Where it is below |
|---|---|---|
| 1. The problem | Who it is for and the task they struggle with today | Opening |
| 2. The walkthrough | What you built, how you designed it, and how you used Fireworks Nexus with your coding agent and model option | Walkthrough |
| 3. A working demo | Run it on screen with a real input and show the result | Demo |
| 4. Your favorite Nexus feature | Say "My favorite feature about Fireworks Nexus is…" and finish it with an example from your build | Closing |

## Before recording

The two redacted Nexus account screenshots the rules ask for are uploaded separately and are not part of the video. See `docs/SUBMISSION.md`.

- Run `npm ci && npm run build && npm start`, then open http://127.0.0.1:8787 in a fresh browser window. The mode pill must read **LOCAL**, and keep it in frame.
- If the page does not open on the starting state, press **Start over**.
- Never present a recording as a live call.

## 1. The problem (about 20 s)

"I asked for Undo on a shared board. Two versions passed every test we had. They still disagreed, and nobody had written the test that would have told us."

On screen: the Pitlane starting state, the requirement "Add Undo to my shared design board.", and the line under the car reading "Version A and Version B both pass the existing single-user tests (A 30/30, B 30/30, measured now)."

## 2. The walkthrough (about 30 s)

Say how it is built and how it was built:

- "PlayDiff searches short interactions breadth-first and stops at the shortest length where the two versions look different. The answer is a test, and a small checked language of approved operations finds an implementation that passes it. A model can only return JSON in that language, never code."
- **How Nexus was used: write this only from what really happened.** Name your coding agent and model option, and give one concrete thing Nexus did for the project. As of the last update to this file there is nothing to cite: `NEXUS_BUILD_LOG.md` records no Nexus-assisted work, and live mode has not been run with a real key. Do not record this part until it is true, and do not describe use that did not happen.

## 3. The demo (about 2 minutes)

These steps were followed in a real browser on 18 Dec 2026, using only the labels named here. Expect about two minutes with realistic pauses and a few scrolls. If the wording on screen has changed since, trust the screen.

| Step | Do this | Say |
|---|---|---|
| 1 | Press **Find the disagreement**. | "Watch the three events: I move the car right, Mira paints it orange, I press Undo." |
| 2 | Let it stop on the last frame. The two panes show an amber **differs** tag. | "Both versions undo something, and both erase Mira's edit. Which is right is a product decision, not a coding one." |
| 3 | Press **Neither — show me**. Focus the car and press Shift+Left until the Assertion preview shows car 07 position going from right to left (or press **Place left**). You will need to scroll down to the canvas. | "Neither. The car should go back, and Mira's paint should stay." |
| 4 | Press **Turn this into a test**. | "Both versions fail my test, field by field." Point at the two tables. |
| 5 | Wait for **Version C** and the "Local policy search" line. | "PlayDiff found an Undo that passes my test and the 30 old ones." |
| 6 | Scroll to **Your tests don't settle this yet**. | "It also checks that my tests pin the behavior down. They don't. Another rule passes everything but, if I move it right, Mira moves it left and I Undo, it puts the car back right." Point at the table: car 07 position, left for Version C, right for the other rule. |
| 7 | Press **Decide this case**, wait for Keep C and Keep D to enable, press **Keep C**, then **Turn this into a test**. | "I answer that one too. Now both answers are locked tests." The result shows "Earlier decisions: 1/1". |
| 8 | Scroll to **Try to break my choice** and press **Run the standard battery**. | "New names, new colors, a mirrored layout. Version C still passes every row. A hardcoded fake that only fits my example fails on three of the five." |
| 9 | Scroll to the top, open the app menu, choose **Excalidraw**, press **Blind challenge**, then **Compare on this scene**. | "Same engine, on a model of Excalidraw, a real open-source editor. Version A selects shapes with the same fill, Version B shapes with the same outline, and they select different shapes." The canvases are labelled "simulated scene". Say so. |
| 10 | Press **Neither — show me**, click the **T** shape to add it to the selection, tick the rule "same fill AND the same outline", press **Turn this into a test**. | "I want both. Two fail, and a new implementation passes." |
| 11 | Press **Run held-out inputs**. | "Nine inputs it was never shown: the same scene with new IDs, and eight other scenes. A fake that only fits this scene fails on most of them." |
| 12 | Point at the evidence panel. | "What you saw is a model of the editor. The real editor ran in a separate pipeline, and its saved result is `fail → fail → pass → fail` on fresh checkouts." |

What counts as the real input: in local mode the requirement text does not change what the search finds. What you provide live is the demonstration (where the car goes, which shapes are selected) and, in the blind challenge, your own starting state: a scene in Excalidraw, a cart in Cart, or in Pitlane your own positions, colors or a pasted trace. Say that plainly if you are asked about it.

## 4. Closing (about 10 s)

"My favorite feature about Fireworks Nexus is…" Finish it with an example you actually observed. There is none to cite yet. Do not record this line until there is.

State the limits a judge should know about:

- Live mode is wired up for all four apps but has only been run against a mock provider, never with a real key, unless that changes before you record.
- The Excalidraw view in the studio is a model. The real editor runs only in the local pipeline.
- Calendar is UTC only, and the Cart rules are illustrative.

## If something goes wrong

- If a step does not behave as written, press **Start over** and redo it from step 1. The state is saved in the browser and survives a reload.
- If you cannot show live Nexus, record the local path above with the **LOCAL** pill visible and say that it is local.

## Stills for editing

These were captured before the ambiguity step existed.

1. `artifacts/screenshots/1440x900-1-start.png`: opening frame
2. `…-2-disagreement.png`: the frozen difference
3. `…-3-correction.png`: the Neither canvas
4. `…-4-repaired.png`: red tables and Version C
5. `…-5-break.png`: try to break my choice
6. `excalidraw-4-result.png`: the Excalidraw held-out table and constant-ID impostor
7. Terminal: `npm run verify:export` and `npx tsx integrations/excalidraw/verify.ts`
