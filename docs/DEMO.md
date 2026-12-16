# Demo script (90–120 s target)

Check the official video rules at https://ultra-fast-buildathon.fireworks.ai/what-to-submit before recording. This script is an editing target, not a rule.

## Uncut local path (keyless)

| Time | Shot | Say / do |
|---|---|---|
| 0:00 | Workbench opens on Pitlane: blue car 07 on the left, **LOCAL** label | "I asked for Undo. Two versions passed every test we had (30 of 30 each, shown under the car)." |
| 0:08 | Press **Find the disagreement** | The cursors play the 3 events: "You move it right, Mira paints it orange, I press Undo. Watch what happens to Mira's paint." |
| 0:20 | Freeze on A and B with amber "differs" | "A leaves it right and blue. B puts it back and blue. Both erase Mira's edit." |
| 0:30 | **Neither — show me**, drag the orange car left | "Neither. It should go back, and stay orange." |
| 0:40 | **Turn this into a test** | Point at the two red tables: "Both versions fail my test, field by field." |
| 0:50 | Version C appears and replays | "PlayDiff searched the approved Undo operations and found one that passes my test and all 30 old ones." |
| 1:00 | **Run the standard battery** | "New names, new colors, mirrored layout. C still passes. A hardcoded fake that only fits my example fails." |
| 1:10 | Switch the app menu to **Excalidraw**, Blind challenge, **Compare on this scene** | "Same engine on a real open-source editor. Fill-matching versus outline-matching. I want both." |
| 1:20 | Select R and T, tick the AND rule, Turn into a test | The evidence panel shows the native `fail → fail → pass → fail` run from the pipeline. |
| 1:35 | **Inspect test** / **Download patch** | Show the real diff. |
| 1:45 | Limitation | "One honest limitation: the live Nexus path is wired up but I have not verified it with a key yet." Replace this with a real observed live example once one exists. |
| 1:50 | Close | "PlayDiff found the question I forgot to ask. My answer is now a test." |

The organizers ask for the line "My favorite feature about Fireworks Nexus is…". Finish it only with a genuinely observed example. At the time of writing there is none to cite; see `NEXUS_BUILD_LOG.md`. Do not record this line until there is.

## Offline fallback (labeled)

If the network or the key is unavailable, record the local path above and keep the **LOCAL** mode pill visible. Do not show a recording as a live call.

## Shot list

1. `artifacts/screenshots/1440x900-1-start.png`: opening frame
2. `…-2-disagreement.png`: the frozen difference
3. `…-3-correction.png`: the Neither canvas
4. `…-4-repaired.png`: red tables and Version C
5. `…-5-break.png`: try to break my choice
6. `excalidraw-4-result.png`: the Excalidraw held-out table and constant-ID impostor
7. Terminal: `npm run verify:export` and `npx tsx integrations/excalidraw/verify.ts`
