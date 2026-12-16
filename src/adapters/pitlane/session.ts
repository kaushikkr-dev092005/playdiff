import type { Candidate } from "../../engine/types.ts";
import { explore, verifyWitness, type SearchConfig, type SearchResult, type Witness } from "../../engine/explore.ts";
import { checkAll, checkCase, type Assertion, type Case } from "../../export/assertions.ts";
import { sha256Hex } from "../../engine/hash.ts";
import { finalizeDecision, type Decision } from "../../export/decision.ts";
import { searchPrograms, type ProgramSearchResult } from "../../policies/search.ts";
import { validateProgram, type Expr } from "../../policies/language.ts";
import { createPitlaneAdapter, PITLANE_ADAPTER_VERSION, type UndoProgram } from "./adapter.ts";
import { baselineCases, pitObservable, type PitRule } from "./checks.ts";
import { policyHash } from "./emit.ts";
import { UNDO_LANGUAGE } from "./language.ts";
import type { PitAction, PitObservation, PitSpace, PitState } from "./model.ts";
import { PITLANE_BASE_PATHS } from "./export.ts";

export type PitCandidate = { id: string; label: string; assumption: string; expr: Expr };

export function asCandidates(ps: readonly PitCandidate[]): Candidate<UndoProgram>[] {
  return ps.map((p) => ({ id: p.id, label: p.label, program: { kind: "policy", expr: p.expr } }));
}

export type Discovery = {
  search: SearchResult<PitAction, PitObservation>;
  featured: Witness<PitAction, PitObservation> | null;
  verified: boolean;
  initial: PitState;
};

/** Runs shortest-mode search and picks a verified witness to feature. */
export function discover(space: PitSpace, cands: readonly PitCandidate[], initial?: PitState, cfg: Partial<SearchConfig> = {}): Discovery {
  const adapter = createPitlaneAdapter(space);
  const init = initial ?? adapter.initial(1);
  const candidates = asCandidates(cands);
  const search = explore(adapter, candidates, init, { mode: "shortest", maxEdits: 4, maxProbes: 1, nodeCap: 20000, timeBudgetMs: 3000, ...cfg });
  const top = search.witnesses[0];
  let featured: Witness<PitAction, PitObservation> | null = null;
  if (top) {
    // Among witnesses tied with the top one on length and information, prefer the
    // one with more distinct actors and fields (presentation only), then stable order.
    const ties = search.witnesses.filter((w) => w.depth === top.depth && Math.abs(w.entropy - top.entropy) < 1e-9);
    featured = [...ties].sort((a, b) => adapter.presentationScore(b.actions) - adapter.presentationScore(a.actions) || a.order - b.order)[0]!;
  }
  const verified = featured ? verifyWitness(adapter, candidates, init, featured.actions).disagree : false;
  return { search, featured, verified, initial: init };
}

export function baseline(space: PitSpace): Case<PitState, PitAction>[] {
  return baselineCases(space, 4);
}

export function decisionCase(d: Pick<Decision, "id" | "initial" | "actions" | "assertions">): Case<PitState, PitAction> {
  return { id: d.id, label: `decision ${d.id.slice(0, 8)}`, initial: d.initial as PitState, actions: d.actions as PitAction[], assertions: d.assertions };
}

export type RepairOutcome = {
  result: ProgramSearchResult;
  constraints: number;
  proposal: PitCandidate | null;
};

/** Local policy search: smallest approved composition satisfying baseline and every locked decision. */
export function repairLocally(
  space: PitSpace,
  decisions: readonly Pick<Decision, "id" | "initial" | "actions" | "assertions">[],
  opts: { maxSize?: number; timeBudgetMs?: number; signal?: { aborted: boolean } } = {},
): RepairOutcome {
  const adapter = createPitlaneAdapter(space);
  const cases = [...decisions.map(decisionCase), ...baseline(space)];
  const accept = (expr: Expr) => {
    const program = { kind: "policy" as const, expr };
    for (const c of cases) if (!checkCase(adapter, pitObservable, c, program).pass) return false;
    return true;
  };
  const result = searchPrograms(UNDO_LANGUAGE, accept, {
    maxSize: opts.maxSize ?? 8,
    maxTried: 200000,
    timeBudgetMs: opts.timeBudgetMs ?? 4000,
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  return {
    result,
    constraints: cases.length,
    proposal: result.found
      ? { id: "C", label: "Version C", assumption: "Smallest approved composition that satisfies the baseline and every locked decision.", expr: result.found }
      : null,
  };
}

export function checkProgram(space: PitSpace, cases: readonly Case<PitState, PitAction>[], expr: Expr) {
  const v = validateProgram(UNDO_LANGUAGE, expr);
  if (!v.ok) return { valid: false as const, errors: v.errors };
  const adapter = createPitlaneAdapter(space);
  return { valid: true as const, ...checkAll(adapter, pitObservable, cases, { kind: "policy", expr }) };
}

export function baseHashes(base: Record<string, string>): Record<string, string> {
  return Object.fromEntries(PITLANE_BASE_PATHS.filter((p) => base[p] !== undefined).map((p) => [p, sha256Hex(base[p]!)]));
}

export function makePitDecision(args: {
  requirement: string;
  initial: PitState;
  actions: PitAction[];
  assertions: Assertion[];
  choice: { kind: "candidate" | "neither"; candidateId: string | null };
  candidates: PitCandidate[];
  selected: PitCandidate | null;
  rule: PitRule | null;
  provenance: Decision["provenance"];
  base: Record<string, string>;
  revision?: number;
  supersedes?: string | null;
  now: string;
}): Decision {
  return finalizeDecision({
    revision: args.revision ?? 1,
    supersedes: args.supersedes ?? null,
    adapter: { id: "pitlane", version: PITLANE_ADAPTER_VERSION },
    requirement: args.requirement,
    initial: args.initial,
    actions: args.actions,
    assertions: args.assertions,
    choice: args.choice,
    candidates: args.candidates.map((c) => ({ id: c.id, label: c.label, hash: policyHash(c.expr), assumption: c.assumption })),
    selected: args.selected ? { id: args.selected.id, label: args.selected.label, hash: policyHash(args.selected.expr) } : null,
    rule: args.rule ? { id: args.rule.id, text: args.rule.text } : null,
    provenance: args.provenance,
    baseFiles: baseHashes(args.base),
    testHash: null,
    createdAt: args.now,
  });
}
