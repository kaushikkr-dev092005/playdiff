import type { Adapter, Candidate, Clock, Outcome, Trace } from "./types.ts";
import { defaultClock } from "./types.ts";

export type RunOptions = { clock?: Clock; timeBudgetMs?: number };

export type RunResult<S, O> = { outcome: Outcome<O>; states: S[] };

/**
 * Replays a trace from an isolated copy of the initial state. Every step
 * receives a structured clone, so candidates can never share mutable state.
 */
export function runTrace<S, A, O, P>(adapter: Adapter<S, A, O, P>, trace: Trace<S, A>, program: P, opts: RunOptions = {}): RunResult<S, O> {
  const clock = opts.clock ?? defaultClock;
  const budget = opts.timeBudgetMs ?? 2000;
  const start = clock();
  let state = structuredClone(trace.initial) as S;
  const states: S[] = [state];
  for (let i = 0; i < trace.actions.length; i++) {
    const action = trace.actions[i]!;
    if (clock() - start > budget) {
      return { outcome: { status: "timeout", reason: `exceeded ${budget} ms`, atStep: i }, states };
    }
    try {
      if (!adapter.legal(state, action)) {
        return {
          outcome: { status: "invalid", reason: `illegal action: ${adapter.describe(action)}`, atStep: i },
          states,
        };
      }
      state = adapter.step(structuredClone(state) as S, action, program);
    } catch (err) {
      return { outcome: { status: "error", reason: errorMessage(err), atStep: i }, states };
    }
    states.push(state);
  }
  try {
    return { outcome: { status: "ok", observed: adapter.observe(state) }, states };
  } catch (err) {
    return { outcome: { status: "error", reason: errorMessage(err), atStep: trace.actions.length }, states };
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message.slice(0, 300);
  return String(err).slice(0, 300);
}

export type OutcomeGroup<O> = {
  key: string;
  observed: O | null;
  candidateIds: string[];
  failure?: { status: string; reason: string };
};

/** Groups candidate outcomes by canonical observation. Failures form their own groups. */
export function groupOutcomes<S, A, O, P>(
  adapter: Adapter<S, A, O, P>,
  candidates: readonly Candidate<P>[],
  outcomes: readonly Outcome<O>[],
): OutcomeGroup<O>[] {
  const groups = new Map<string, OutcomeGroup<O>>();
  outcomes.forEach((o, i) => {
    const id = candidates[i]!.id;
    const key = o.status === "ok" ? "ok:" + adapter.canonical(o.observed) : `${o.status}:${o.reason}`;
    const g = groups.get(key);
    if (g) g.candidateIds.push(id);
    else
      groups.set(key, {
        key,
        observed: o.status === "ok" ? o.observed : null,
        candidateIds: [id],
        ...(o.status === "ok" ? {} : { failure: { status: o.status, reason: o.reason } }),
      });
  });
  return [...groups.values()];
}

export function compareOnTrace<S, A, O, P>(adapter: Adapter<S, A, O, P>, trace: Trace<S, A>, candidates: readonly Candidate<P>[], opts: RunOptions = {}) {
  const runs = candidates.map((c) => runTrace(adapter, trace, c.program, opts));
  const outcomes = runs.map((r) => r.outcome);
  const groups = groupOutcomes(adapter, candidates, outcomes);
  const failed = outcomes.some((o) => o.status !== "ok");
  const okGroups = groups.filter((g) => !g.failure);
  return { runs, outcomes, groups, failed, disagree: okGroups.length > 1 };
}
