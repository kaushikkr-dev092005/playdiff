/**
 * App-agnostic workflow steps used by the studio. Pure functions over a
 * StudioApp, so they can be unit tested without a browser.
 */
import { explore, verifyWitness } from "../engine/explore.ts";
import { runTrace } from "../engine/execute.ts";
import { minimizeTrace } from "../engine/minimize.ts";
import { sha256Hex } from "../engine/hash.ts";
import { checkAll, checkCase, type Assertion, type Case, type CaseResult } from "../export/assertions.ts";
import { finalizeDecision, findConflicts, type Decision } from "../export/decision.ts";
import { contentHash } from "../engine/hash.ts";
import { validateProgram, type Expr } from "../policies/language.ts";
import type { Candidate } from "../engine/types.ts";
import type { Program, StudioApp, StudioCandidate } from "./apps/types.ts";

export type AnyApp = StudioApp<any, any, any, any>;

export function toEngine(cands: readonly StudioCandidate[]): Candidate<Program>[] {
  return cands.map((c) => ({ id: c.id, label: c.label, program: { kind: "policy", expr: c.expr } }));
}

export function candidateHash(lang: { id: string; version: string }, expr: Expr): string {
  return contentHash({ language: lang.id, version: lang.version, expr });
}

export type Group = { candidateIds: string[]; observed: unknown; failure?: { status: string; reason: string } };

export type SearchSummary = {
  initial: unknown;
  actions: unknown[];
  groups: Group[];
  label: "shortest" | "reduced" | "as authored";
  explored: number;
  editNodes: number;
  probeNodes: number;
  depth: number | null;
  maxDepthReached: number;
  witnessCount: number;
  cutShort: string | null;
  elapsedMs: number;
  alternatives: unknown[][];
  availability: number;
  failures: { candidateId: string; reason: string }[];
  config: Record<string, unknown>;
};

export function runDiscovery(
  app: AnyApp,
  space: unknown,
  cands: readonly StudioCandidate[],
  opts: { initial?: unknown; config?: Record<string, unknown>; signal?: { aborted: boolean } } = {},
):
  | SearchSummary
  | {
      none: true;
      explored: number;
      editNodes: number;
      probeNodes: number;
      cutShort: string | null;
      maxDepthReached: number;
      elapsedMs: number;
      failures: { candidateId: string; reason: string }[];
      config: Record<string, unknown>;
    } {
  const adapter = app.makeAdapter(space);
  const initial = opts.initial ?? adapter.initial(1);
  const engineCands = toEngine(cands);
  const config = { ...app.searchConfig, ...(opts.config ?? {}) };
  const r = explore(adapter, engineCands, initial, { ...config, ...(opts.signal ? { signal: opts.signal } : {}) });
  const failures = r.failures.slice(0, 5).map((f) => ({ candidateId: f.candidateId, reason: f.reason }));
  const top = r.witnesses[0];
  if (!top) {
    return {
      none: true,
      explored: r.stats.nodes,
      editNodes: r.stats.editNodes,
      probeNodes: r.stats.probeNodes,
      cutShort: r.cutShort,
      maxDepthReached: r.stats.maxDepthReached,
      elapsedMs: r.stats.elapsedMs,
      failures,
      config,
    };
  }
  const ties = r.witnesses.filter((w) => w.depth === top.depth && Math.abs(w.entropy - top.entropy) < 1e-9);
  const score = app.presentationScore ?? (() => 0);
  const featured = [...ties].sort((a, b) => score(b.actions) - score(a.actions) || a.order - b.order)[0]!;
  const v = verifyWitness(adapter, engineCands, initial, featured.actions);
  if (!v.disagree) throw new Error("witness did not reproduce from scratch");
  return {
    initial,
    actions: featured.actions,
    groups: v.groups.map((g) => ({ candidateIds: g.candidateIds, observed: g.observed, ...(g.failure ? { failure: g.failure } : {}) })),
    label: r.shortestProven ? "shortest" : "reduced",
    explored: r.stats.nodes,
    editNodes: r.stats.editNodes,
    probeNodes: r.stats.probeNodes,
    depth: r.firstSeparatingDepth,
    maxDepthReached: r.stats.maxDepthReached,
    witnessCount: r.witnesses.length,
    cutShort: r.cutShort,
    elapsedMs: r.stats.elapsedMs,
    alternatives: r.witnesses
      .filter((w) => w !== featured)
      .slice(0, 6)
      .map((w) => w.actions),
    availability: r.availability.length,
    failures,
    config,
  };
}

/** Compares candidates on a user-authored trace, reducing it when it disagrees. */
export function compareAuthoredTrace(app: AnyApp, space: unknown, cands: readonly StudioCandidate[], initial: unknown, actions: unknown[]) {
  const adapter = app.makeAdapter(space);
  const engineCands = toEngine(cands);
  const v = verifyWitness(adapter, engineCands, initial, actions);
  const invalid = v.outcomes.find((o) => o.status !== "ok");
  if (invalid && "reason" in invalid) return { error: `${invalid.status}: ${invalid.reason} (step ${invalid.atStep + 1})` };
  if (!v.disagree) return { agree: true as const, groups: v.groups };
  const m = minimizeTrace(adapter, engineCands, initial, actions);
  const red = verifyWitness(adapter, engineCands, initial, m.actions);
  return { agree: false as const, original: actions.length, actions: m.actions, label: m.label, groups: red.groups };
}

/** Per-candidate states after each action, for synchronized replay. */
export function replayFrames(app: AnyApp, space: unknown, initial: unknown, actions: readonly unknown[], cands: readonly StudioCandidate[]) {
  const adapter = app.makeAdapter(space);
  return toEngine(cands).map((c) => runTrace(adapter, { initial, actions }, c.program).states);
}

export function baselineReport(app: AnyApp, space: unknown, cands: readonly StudioCandidate[]) {
  const adapter = app.makeAdapter(space);
  const cases = app.baseline(space);
  return cands.map((c) => {
    const v = validateProgram(app.language, c.expr);
    if (!v.ok) return { candidateId: c.id, valid: false, pass: false, total: cases.length, failed: cases.length, errors: v.errors };
    const r = checkAll(adapter, app.observable, cases, { kind: "policy", expr: c.expr });
    return { candidateId: c.id, valid: true, pass: r.pass, total: cases.length, failed: r.results.filter((x) => !x.pass).length, errors: [] as string[] };
  });
}

export function decisionCase(d: Pick<Decision, "id" | "initial" | "actions" | "assertions">): Case<unknown, unknown> {
  return { id: d.id, label: `decision ${d.id.slice(0, 8)}`, initial: d.initial, actions: d.actions, assertions: d.assertions };
}

export function checkCandidate(app: AnyApp, space: unknown, cases: readonly Case<unknown, unknown>[], expr: Expr): CaseResult[] {
  const adapter = app.makeAdapter(space);
  return cases.map((c) => checkCase(adapter, app.observable, c, { kind: "policy", expr }));
}

export function assertionsFrom(app: AnyApp, observed: unknown, paths: readonly string[]): Assertion[] {
  return paths.map((path) => ({ path, expected: app.observable.read(observed, path) }));
}

export function baseHashes(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(files).map(([p, c]) => [p, sha256Hex(c)]));
}

export function buildDecision(args: {
  app: AnyApp;
  requirement: string;
  initial: unknown;
  actions: unknown[];
  assertions: Assertion[];
  choice: Decision["choice"];
  candidates: StudioCandidate[];
  selected: StudioCandidate | null;
  rule: { id: string; text: string } | null;
  provenance: Decision["provenance"];
  revision?: number;
  supersedes?: string | null;
  now: string;
}): Decision {
  const lang = args.app.language;
  return finalizeDecision({
    revision: args.revision ?? 1,
    supersedes: args.supersedes ?? null,
    adapter: { id: args.app.id, version: args.app.adapterVersion },
    requirement: args.requirement.slice(0, 500),
    initial: args.initial,
    actions: args.actions,
    assertions: args.assertions,
    choice: args.choice,
    candidates: args.candidates.map((c) => ({ id: c.id, label: c.label, hash: candidateHash(lang, c.expr), assumption: c.assumption.slice(0, 400) })),
    selected: args.selected ? { id: args.selected.id, label: args.selected.label, hash: candidateHash(lang, args.selected.expr) } : null,
    rule: args.rule,
    provenance: args.provenance,
    baseFiles: baseHashes(args.app.baseFiles),
    testHash: null,
    createdAt: args.now,
  });
}

export { findConflicts };
