/**
 * Validation for the workbench state persisted in localStorage. It may come
 * from an older build or be damaged, so it is only restored when the whole
 * value has the expected shape and the app can actually replay it. Anything
 * else is discarded and the workbench starts fresh.
 */
import { z } from "zod";
import { StoredDecisionSchema } from "./store.ts";
import { validateProgram, type Expr } from "../policies/language.ts";
import { baselineReport, replayFrames, type AnyApp } from "./flow.ts";
import type { StudioCandidate } from "./apps/types.ts";
import type { Session } from "./Workbench.tsx";

export const SESSION_VERSION = 1;

const text = z.string();
const count = z.number();
const loose = z.record(text, z.unknown());

const candidate = z.object({
  id: text,
  label: text,
  assumption: text,
  expr: z.looseObject({ op: text }),
  source: z.enum(["authored", "local-search", "nexus", "recorded"]),
});

const caseResult = z.looseObject({
  caseId: text,
  pass: z.boolean(),
  status: z.enum(["pass", "assertion", "invalid", "error", "timeout"]),
  failures: z.array(z.looseObject({ path: text })),
});

const failures = z.array(z.looseObject({ candidateId: text, reason: text }));

const search = z.looseObject({
  actions: z.array(z.unknown()).min(1),
  groups: z.array(z.looseObject({ candidateIds: z.array(text) })),
  label: z.enum(["shortest", "reduced", "as authored"]),
  explored: count,
  editNodes: count,
  probeNodes: count,
  depth: count.nullable(),
  maxDepthReached: count,
  witnessCount: count,
  cutShort: text.nullable(),
  elapsedMs: count,
  alternatives: z.array(z.array(z.unknown())),
  availability: count,
  failures,
  config: loose,
});

const schema = z.looseObject({
  v: z.literal(SESSION_VERSION),
  requirement: text,
  // 0 is valid: a blind challenge can start from a state that only needs the probe.
  maxEdits: z.number().int().min(0),
  seed: count,
  candidates: z.array(candidate),
  baseline: z.array(z.looseObject({ candidateId: text, total: count, failed: count })).nullable(),
  search: search.nullable(),
  noDiff: z
    .looseObject({ explored: count, editNodes: count, probeNodes: count, cutShort: text.nullable(), maxDepthReached: count, failures, config: loose })
    .nullable(),
  phase: z.enum(["ready", "compare", "nodiff", "assert", "tested"]),
  frame: z.number().int().min(0),
  choice: z.object({ kind: z.enum(["candidate", "neither"]), candidateId: text.nullable() }).nullable(),
  selected: z.array(text),
  ruleId: text.nullable(),
  decision: StoredDecisionSchema.nullable(),
  test: z.object({ path: text, content: text, hash: text }).nullable(),
  preChecks: z.array(z.object({ candidateId: text, result: caseResult })).nullable(),
  conflicts: z.array(z.looseObject({ path: text, existingId: text })).nullable(),
  repair: z
    .looseObject({
      status: z.enum(["searching", "found", "none", "cancelled", "error"]),
      source: z.enum(["local-search", "nexus"]),
      tried: count.optional(),
      ms: count.optional(),
      constraints: count.optional(),
      attempts: count.optional(),
      message: text.optional(),
      provenance: z.looseObject({ requestedModel: text, returnedModel: text.nullable(), durationMs: count }).nullable().optional(),
    })
    .nullable(),
  proposal: candidate.nullable(),
  post: z
    .object({
      decision: caseResult,
      locked: z.array(z.object({ id: text, pass: z.boolean() })),
      baselinePass: z.boolean(),
      baselineFailed: count,
      baselineTotal: count,
    })
    .nullable(),
  liveNote: text.nullable(),
  liveProvenance: loose.nullable(),
});

/** Returns the restorable session, or null if `value` should be discarded. */
export function restoreSession(app: AnyApp, value: unknown): Session | null {
  const parsed = schema.safeParse(value);
  if (!parsed.success) return null;
  const raw = value as Record<string, unknown>;
  const { v: _v, ...rest } = parsed.data;
  const s = { ...rest, space: raw.space, initial: raw.initial ?? null, correction: raw.correction ?? null } as unknown as Session;

  const needsSearch = s.phase === "compare" || s.phase === "assert" || s.phase === "tested";
  if (needsSearch !== (s.search !== null)) return null;
  if (s.phase === "nodiff" && s.noDiff === null) return null;

  // Shape alone is not enough: states and actions are app-specific. Exercise what the first render will.
  try {
    const all: StudioCandidate[] = [...s.candidates, ...(s.proposal ? [s.proposal] : [])];
    if (all.some((c) => !validateProgram(app.language, c.expr as Expr).ok)) return null;
    const adapter = app.makeAdapter(s.space);
    const initial = s.initial ?? adapter.initial(s.seed);
    app.observable.paths(adapter.observe(initial));
    baselineReport(app, s.space, s.candidates);
    if (s.search) {
      for (const a of [...s.search.actions, ...s.search.alternatives.flat()]) if (typeof adapter.describe(a) !== "string") return null;
      for (const frames of replayFrames(app, s.space, s.search.initial, s.search.actions, all))
        for (const state of frames) app.observable.paths(adapter.observe(state));
    }
    if (s.correction !== null) app.observable.paths(s.correction);
  } catch {
    return null;
  }
  return s;
}
