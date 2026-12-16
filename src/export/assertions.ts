import type { Adapter, Candidate } from "../engine/types.ts";
import { runTrace } from "../engine/execute.ts";
import { canonicalJson } from "../engine/canonical.ts";

/** A field-level expectation on an observation, e.g. { path: "car-07.paint", expected: "orange" }. */
export type Assertion = { path: string; expected: unknown };

export interface Observable<O> {
  paths(o: O): string[];
  read(o: O, path: string): unknown;
  describePath(path: string): string;
}

export type Case<S, A> = { id: string; label: string; initial: S; actions: A[]; assertions: Assertion[] };

export type FieldFailure = { path: string; expected: unknown; observed: unknown };

export type CaseResult = {
  caseId: string;
  pass: boolean;
  status: "pass" | "assertion" | "invalid" | "error" | "timeout";
  failures: FieldFailure[];
  reason?: string;
};

export function checkCase<S, A, O, P>(adapter: Adapter<S, A, O, P>, obs: Observable<O>, c: Case<S, A>, program: P): CaseResult {
  const { outcome } = runTrace(adapter, { initial: c.initial, actions: c.actions }, program);
  if (outcome.status !== "ok") return { caseId: c.id, pass: false, status: outcome.status, failures: [], reason: outcome.reason };
  const failures: FieldFailure[] = [];
  for (const a of c.assertions) {
    const observed = obs.read(outcome.observed, a.path);
    if (canonicalJson(observed ?? null) !== canonicalJson(a.expected ?? null)) failures.push({ path: a.path, expected: a.expected, observed });
  }
  return { caseId: c.id, pass: failures.length === 0, status: failures.length ? "assertion" : "pass", failures };
}

export function checkAll<S, A, O, P>(
  adapter: Adapter<S, A, O, P>,
  obs: Observable<O>,
  cases: readonly Case<S, A>[],
  program: P,
): { pass: boolean; results: CaseResult[]; firstFailure: CaseResult | null } {
  const results = cases.map((c) => checkCase(adapter, obs, c, program));
  const firstFailure = results.find((r) => !r.pass) ?? null;
  return { pass: firstFailure === null, results, firstFailure };
}

export function checkCandidates<S, A, O, P>(
  adapter: Adapter<S, A, O, P>,
  obs: Observable<O>,
  cases: readonly Case<S, A>[],
  candidates: readonly Candidate<P>[],
) {
  return candidates.map((c) => ({ candidateId: c.id, ...checkAll(adapter, obs, cases, c.program) }));
}
