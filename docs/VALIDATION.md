# Independent validation (self-guided task)

**Status: pending. No external developer has taken part yet.** Publish only real feedback, and only with consent.

## Task for 3–5 developers (about 30 minutes)

1. Clone the repository, then run `npm ci`, `npm run dev` and open the studio. Write down how long it takes to reach the first disagreement.
2. On Pitlane, reject both versions, demonstrate a correction and export the patch. Apply it to `examples/pitlane-app` as described in the ZIP's `VERIFY.md`.
3. Revert `src/undo.ts` while keeping the new test, then run `npm test`. Did the test catch the regression?
4. Connect a second small app using only `docs/ARCHITECTURE.md` (Adapter model) and `npm run playdiff -- init <id>`. Fill in the adapter and run `npm run playdiff -- doctor <id>`.

## Record per participant

| Field | Value |
|---|---|
| Participant (pseudonym, consent given) | |
| Setup time to first disagreement | |
| Interventions needed (who, what) | |
| Steps completed (1–4) | |
| Confusing moments | |
| Exported test caught the regression? | |
