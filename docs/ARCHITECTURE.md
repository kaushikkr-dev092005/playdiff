# Architecture

PlayDiff is one npm package with clear module boundaries. The engine knows nothing about cars, Undo, carts, calendars or shapes.

| Module | Owns |
|---|---|
| `src/engine` | Canonical JSON, SHA-256, isolated replay (`runTrace`), breadth-first search (`explore`), outcome grouping, entropy ranking, trace reduction (`minimizeTrace`) |
| `src/policies` | Typed policy language: validator, bounded interpreter, TypeScript emitter, bottom-up program enumerator, shared local repair |
| `src/adapters/*` | Per-app state model, action alphabet and legality, observables, approved primitives, baselines, rules a user may confirm, held-out inputs, emitters |
| `src/export` | Field assertions and checking, versioned decisions (Zod), conflict detection, unified diff writer, export manifests |
| `src/studio` | React workbench: synchronized replay, timeline, decisions, correction editors, inspector, IndexedDB store |
| `src/sdk`, `src/cli` | Integration manifest schema and contract for real apps; `playdiff init/doctor/compare/verify` |
| `server/nexus` | Same-origin inference routes, prompts, budgets, validation, provenance |
| `integrations/excalidraw` | Real upstream integration: worktrees, native observation, native tests, patches, verification |
| `examples/*` | Clean bases for Pitlane, Cart and Calendar that exported patches apply to |
| `tests` | Independent oracle (`tests/reference/oracle.ts`), unit, property-style, export and provider tests |

## Adapter model

An adapter implements `Adapter<S, A, O, P>` (`src/engine/types.ts`):

- `initial`, `next` (finite, stably ordered action alphabet), `legal`, `step(state, action, program)`, `observe`, `canonical`, `describe`
- `kind(action)`: `"edit"` (shared, identical for all candidates) or `"probe"` (the behavior under test)
- `actionKey`: identity used to intersect alphabets across candidates
- `futureKey` (optional): a key that proves two states have the same future. It is used only when pruning is enabled.

Actions are semantic operations with absolute values, such as `setPosition` or `setPaint`, each with an actor and an object ID. Raw screen coordinates are never used. Every candidate replays from its own structured clone of the same initial state and the same actions. Equality is canonical sorted-key JSON over the relevant observables only.

## Search

`explore` runs breadth-first search with a stable tie-break (the alphabet order). It has a node cap, a time budget and a cancellation signal, and separate limits for edits and probes.

- At each node it expands only actions that are legal in every active candidate. An action that is legal in only some candidates is recorded as an availability difference.
- Exceptions are recorded as execution failures, never as disagreements.
- A node where the outputs separate becomes a witness and is not expanded further. Shortest mode stops after the first separating depth. Every shallower depth was fully evaluated, so the witness is provably shortest within the alphabet. If the search is cut short first, `cutShort` says so and no shortness claim is made.
- Visible state is never used to deduplicate. With pruning off (the default, and always the case in the benchmark), every distinct history is counted. With pruning on, the only key used is `futureKey`, which covers the full history, not the picture.
- Witnesses are ranked by length, then by partition entropy `H = -Σ p log2 p` over candidate groups, then by discovery order. The studio then prefers witnesses with more distinct actors and fields. This last preference is presentation only and is documented in `src/studio/flow.ts`.

**Complexity.** For an alphabet of size `k`, at most `d` edits and one terminal probe, the search visits at most `Σ_{i≤d} k^i` edit nodes plus one probe node per edit node. For Pitlane, `k = 4` and `d = 4`, which gives 340 edit nodes and 310 probe nodes (310 because a probe requires at least one edit by its actor). In shortest mode the Pitlane search stops after 98 nodes.

**Reduction.** `minimizeTrace` removes chunks of events, then single events, and keeps a removal only if three things still hold: every candidate replays legally from scratch, no candidate fails, and the grouping of candidates by outcome is unchanged. A reduced trace is labeled "reduced", never "shortest".

## Synthesis language

Programs are JSON objects of the form `{ "op": ..., ...args }`. Each adapter registers typed operators with `expr`, `fn` (a per-item predicate or function), `enum` and `int` arguments. The built-ins are `if`, `and`, `or`, `not` and `true`.

`validateProgram` rejects all of the following:

- unknown operators and unknown keys
- type mismatches
- item operators used outside their scope
- bad enum or int literals
- programs that are too deep or have too many nodes

`evaluate` enforces an operation budget. `emitExpression` builds TypeScript from fixed per-operator templates. Model text never reaches a compiler: the validated JSON is the only input to the emitter. Tests compare the emitted reducer with the interpreter on all 310 reference traces for 152 programs.

Pitlane Undo indexes are event identities (`seq`), not array positions. A missing index (`null`) makes `prefix` and `removeAt` return the list unchanged, so one list's index can never remove a different event from another list.

## Ambiguity check

A program that passes every case is one answer, not necessarily the only one. After an implementation passes, `findAmbiguity` (`src/policies/ambiguity.ts`) enumerates other programs up to size 7, keeps those that satisfy the baseline and every locked decision, and runs `explore` on each against the chosen program. The first size with a rival that separates yields the question shown to the user, using that size's shortest witness. The search has a time limit and yields to the UI thread while it runs. A negative result is worded according to whether the search completed.

## Decisions, tests, patches

A decision (`src/export/decision.ts`) stores:

- the adapter version and the requirement
- the exact initial state and the ordered semantic actions
- the selected field assertions
- the candidate hashes, the chosen implementation and the optional confirmed rule
- provenance and base-file hashes

Its ID is the canonical hash of its content. Imports are parsed with Zod. The importer checks the hash and the adapter-specific schema, and warns when the adapter version differs.

A decision's ID is a checksum, not a signature: anyone can write a file whose hash matches. Each app therefore validates the starting state, actions and assertion paths of an imported decision, and the emitters refuse values that would be written into source code unquoted.

Generated tests come from trusted templates. Their expected values are the approved observation and are never computed by the code under test. Each test imports the target through the app's stable public functions, so any implementation can be swapped in without editing the test. If a new answer conflicts with a locked decision (same inputs, a different value on an overlapping field), PlayDiff shows both side by side. The new answer is accepted only as an explicit superseding revision, and the earlier revision is kept.

## Isolation boundaries

- Browser: runs adapters, search, local repair and test previews. Its status label is "Local assertion passed", never "Vitest passed".
- Node server: serves the build and the three API routes. It holds the Fireworks key. It never executes uploaded files or visitor repositories.
- Local CLI and pipelines: run Vitest and git in temporary copies (`verify:export`), or in git worktrees of the pinned upstream outside this repository (`%TEMP%/playdiff-wt` by default). Commands come from a validated manifest allowlist, and child processes get `FIREWORKS_API_KEY=""`.

## Real integration (Excalidraw)

`integrations/excalidraw/manifest.json` records the following:

- the upstream URL and commit, the license and the package manager
- the selectors, insertion points, editable paths, approved operations and allowlisted commands

The pipeline:

1. Searches the bounded scene space (simulated).
2. For each candidate, creates a fresh worktree, installs offline from the pnpm store and writes the candidate files. It then writes a temporary observer test that builds the scenes with the upstream `API` helpers, runs `h.app.actionManager.executeAction(actionSelectSimilar)` and records `h.state.selectedElementIds`. The observer is deleted before any patch is made.
3. Compares three results as sets: the adapter's prediction, the compiled rule module and the native selection. Any mismatch stops the pipeline.
4. Repairs through the checked language and observes the repair natively.
5. Emits the candidate patches, the repair patch, the native test patch and a combined final patch, generated with `git diff` against the pinned commit.
6. In fresh worktrees, runs the native test against A, B, the repair, and the repair with its rule reverted (expected `fail → fail → pass → fail`). It accepts only assertion failures in the single decision test. It also runs `tsc`, the upstream selection and context-menu tests, optionally the package build, and optionally the full suite against a clean baseline.

## Known limits

- Search is exhaustive only within small, documented alphabets.
- Local repair enumerates programs up to a size bound (7–9 nodes). Anything larger is reported as unresolved.
- Rules a user may confirm are a fixed, documented list per adapter. PlayDiff never infers general invariants from one example.
- Live synthesis is implemented but unverified in this build.
