import type { Adapter, Candidate } from "./types.ts";
import { compareOnTrace } from "./execute.ts";

export type MinimizeResult<A> = {
  actions: A[];
  originalLength: number;
  attempts: number;
  /** "reduced" unless a complete lower-depth search proved shortness elsewhere. */
  label: "reduced" | "unchanged";
};

/**
 * Delta-debugging style reduction. Removes chunks, then single events, keeping a
 * candidate only if: every action is legal in every candidate, every candidate
 * replays successfully from scratch, and the grouping of candidates by outcome
 * is identical to the original disagreement.
 */
export function minimizeTrace<S, A, O, P>(
  adapter: Adapter<S, A, O, P>,
  candidates: readonly Candidate<P>[],
  initial: S,
  actions: readonly A[],
  maxAttempts = 2000,
): MinimizeResult<A> {
  const partitionOf = (acts: readonly A[]): string | null => {
    const r = compareOnTrace(adapter, { initial, actions: acts }, candidates);
    if (r.failed || !r.disagree) return null;
    return r.groups
      .map((g) => [...g.candidateIds].sort().join(","))
      .sort()
      .join("|");
  };
  const target = partitionOf(actions);
  if (target === null) throw new Error("minimizeTrace: the input trace does not show a clean disagreement");

  let current = [...actions];
  let attempts = 0;
  let chunk = Math.max(1, Math.floor(current.length / 2));
  while (chunk >= 1 && attempts < maxAttempts) {
    let removed = false;
    for (let startIdx = 0; startIdx + chunk <= current.length && attempts < maxAttempts;) {
      const trial = [...current.slice(0, startIdx), ...current.slice(startIdx + chunk)];
      attempts++;
      if (trial.length > 0 && partitionOf(trial) === target) {
        current = trial;
        removed = true;
      } else {
        startIdx += 1;
      }
    }
    if (!removed) chunk = Math.floor(chunk / 2);
  }
  return {
    actions: current,
    originalLength: actions.length,
    attempts,
    label: current.length < actions.length ? "reduced" : "unchanged",
  };
}
