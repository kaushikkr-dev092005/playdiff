import type { Adapter, Candidate, Clock } from "./types.ts";
import { defaultClock } from "./types.ts";
import { errorMessage, groupOutcomes, runTrace, type OutcomeGroup } from "./execute.ts";
import type { Outcome } from "./types.ts";
import { partitionEntropy } from "./score.ts";

export type SearchMode = "shortest" | "exhaustive";

export type SearchConfig = {
  mode: SearchMode;
  maxEdits: number;
  maxProbes: number;
  /** When true, no action may follow a probe (e.g. "append exactly one Undo"). */
  probeTerminal: boolean;
  nodeCap: number;
  timeBudgetMs: number;
  /** Only prune with adapter.futureKey, and only when explicitly allowed. */
  prune: boolean;
  /** Keep every evaluated trace and its groups (benchmarks). */
  recordAll?: boolean;
  maxWitnesses?: number;
  signal?: { aborted: boolean };
  clock?: Clock;
};

export const defaultSearchConfig: SearchConfig = {
  mode: "shortest",
  maxEdits: 4,
  maxProbes: 1,
  probeTerminal: true,
  nodeCap: 20000,
  timeBudgetMs: 3000,
  prune: false,
  maxWitnesses: 64,
};

export type Witness<A, O> = {
  kind: "output";
  actions: A[];
  depth: number;
  edits: number;
  probes: number;
  groups: OutcomeGroup<O>[];
  entropy: number;
  order: number;
};

export type AvailabilityWitness<A> = {
  kind: "availability";
  actions: A[];
  availableIn: string[];
  unavailableIn: string[];
  order: number;
};

export type FailureRecord<A> = {
  actions: A[];
  candidateId: string;
  status: "invalid" | "error" | "timeout";
  reason: string;
};

export type Evaluated<A, O> = { actions: A[]; edits: number; probes: number; groups: OutcomeGroup<O>[] };

export type SearchStats = {
  nodes: number;
  editNodes: number;
  probeNodes: number;
  pruned: number;
  maxDepthReached: number;
  perDepth: { depth: number; nodes: number; witnesses: number }[];
  elapsedMs: number;
};

export type SearchResult<A, O> = {
  config: Omit<SearchConfig, "signal" | "clock">;
  candidateIds: string[];
  witnesses: Witness<A, O>[];
  availability: AvailabilityWitness<A>[];
  failures: FailureRecord<A>[];
  evaluated: Evaluated<A, O>[];
  stats: SearchStats;
  cutShort: null | "nodeCap" | "time" | "cancelled";
  firstSeparatingDepth: number | null;
  /** True when every trace shorter than the first witness was evaluated (so the witness is provably shortest). */
  shortestProven: boolean;
};

type Node<S, A> = {
  actions: A[];
  states: (S | null)[]; // null => candidate failed earlier on this path
  edits: number;
  probes: number;
  terminal: boolean;
};

export function explore<S, A, O, P>(
  adapter: Adapter<S, A, O, P>,
  candidates: readonly Candidate<P>[],
  initial: S,
  cfgIn: Partial<SearchConfig> = {},
): SearchResult<A, O> {
  const cfg: SearchConfig = { ...defaultSearchConfig, ...cfgIn };
  const clock = cfg.clock ?? defaultClock;
  const start = clock();
  const maxDepth = cfg.maxEdits + cfg.maxProbes;
  const witnesses: Witness<A, O>[] = [];
  const availability: AvailabilityWitness<A>[] = [];
  const failures: FailureRecord<A>[] = [];
  const evaluated: Evaluated<A, O>[] = [];
  const stats: SearchStats = {
    nodes: 0,
    editNodes: 0,
    probeNodes: 0,
    pruned: 0,
    maxDepthReached: 0,
    perDepth: [],
    elapsedMs: 0,
  };
  const seen = new Set<string>();
  let cutShort: SearchResult<A, O>["cutShort"] = null;
  let order = 0;
  let firstSeparatingDepth: number | null = null;

  let frontier: Node<S, A>[] = [
    {
      actions: [],
      states: candidates.map(() => structuredClone(initial) as S),
      edits: 0,
      probes: 0,
      terminal: false,
    },
  ];

  outer: for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth++) {
    const next: Node<S, A>[] = [];
    let depthNodes = 0;
    let depthWitnesses = 0;
    for (const node of frontier) {
      if (node.terminal) continue;
      const active = node.states.map((s, i) => (s === null ? -1 : i)).filter((i) => i >= 0);
      if (active.length < 2) continue;

      // Alphabets per active candidate; expand only actions legal in all of them.
      const alphabets = active.map((i) => adapter.next(node.states[i] as S));
      const keySets = alphabets.map((alpha) => new Set(alpha.map((a) => adapter.actionKey(a))));
      const allKeys = new Map<string, A>();
      for (const alpha of alphabets) for (const a of alpha) if (!allKeys.has(adapter.actionKey(a))) allKeys.set(adapter.actionKey(a), a);

      for (const [key, action] of allKeys) {
        const kind = adapter.kind(action);
        if (kind === "edit" && node.edits >= cfg.maxEdits) continue;
        if (kind === "probe" && node.probes >= cfg.maxProbes) continue;
        const inAll = keySets.every((ks) => ks.has(key));
        if (!inAll) {
          availability.push({
            kind: "availability",
            actions: [...node.actions, action],
            availableIn: active.filter((_, j) => keySets[j]!.has(key)).map((i) => candidates[i]!.id),
            unavailableIn: active.filter((_, j) => !keySets[j]!.has(key)).map((i) => candidates[i]!.id),
            order: order++,
          });
          continue;
        }

        if (cfg.signal?.aborted) {
          cutShort = "cancelled";
          break outer;
        }
        if (stats.nodes >= cfg.nodeCap) {
          cutShort = "nodeCap";
          break outer;
        }
        if (clock() - start > cfg.timeBudgetMs) {
          cutShort = "time";
          break outer;
        }

        stats.nodes++;
        depthNodes++;
        if (kind === "edit") stats.editNodes++;
        else stats.probeNodes++;
        stats.maxDepthReached = Math.max(stats.maxDepthReached, depth);

        const actions = [...node.actions, action];
        const childStates: (S | null)[] = node.states.map(() => null);
        const outcomes: Outcome<O>[] = [];
        const outCandidates: Candidate<P>[] = [];
        for (const i of active) {
          const cand = candidates[i]!;
          try {
            const s = adapter.step(structuredClone(node.states[i] as S) as S, action, cand.program);
            childStates[i] = s;
            outcomes.push({ status: "ok", observed: adapter.observe(s) });
          } catch (err) {
            failures.push({ actions, candidateId: cand.id, status: "error", reason: errorMessage(err) });
            outcomes.push({ status: "error", reason: errorMessage(err), atStep: actions.length - 1 });
          }
          outCandidates.push(cand);
        }
        const groups = groupOutcomes(adapter, outCandidates, outcomes);
        const okGroups = groups.filter((g) => !g.failure);
        const edits = node.edits + (kind === "edit" ? 1 : 0);
        const probes = node.probes + (kind === "probe" ? 1 : 0);
        if (cfg.recordAll) evaluated.push({ actions, edits, probes, groups });

        if (okGroups.length > 1) {
          depthWitnesses++;
          if (firstSeparatingDepth === null) firstSeparatingDepth = depth;
          if (witnesses.length < (cfg.maxWitnesses ?? Infinity) || cfg.mode === "exhaustive") {
            witnesses.push({
              kind: "output",
              actions,
              depth,
              edits,
              probes,
              groups,
              entropy: partitionEntropy(okGroups.map((g) => g.candidateIds.length)),
              order: order++,
            });
          }
          continue; // a separated node is not expanded further
        }

        const terminal = kind === "probe" && cfg.probeTerminal;
        if (cfg.prune && adapter.futureKey && !terminal) {
          const fk = `${edits}|${probes}|` + childStates.map((s) => (s === null ? "x" : adapter.futureKey!(s))).join("|");
          if (seen.has(fk)) {
            stats.pruned++;
            continue;
          }
          seen.add(fk);
        }
        next.push({ actions, states: childStates, edits, probes, terminal });
      }
    }
    stats.perDepth.push({ depth, nodes: depthNodes, witnesses: depthWitnesses });
    if (cfg.mode === "shortest" && firstSeparatingDepth !== null) break;
    frontier = next;
  }

  stats.elapsedMs = clock() - start;
  const { signal: _s, clock: _c, ...configOut } = cfg;
  return {
    config: configOut,
    candidateIds: candidates.map((c) => c.id),
    witnesses: rankWitnesses(witnesses),
    availability,
    failures,
    evaluated,
    stats,
    cutShort,
    firstSeparatingDepth,
    // BFS finishes every shorter depth before it can reach the witness depth, and pruning only
    // removes states with provably identical futures, so any witness found is shortest in the alphabet.
    shortestProven: firstSeparatingDepth !== null,
  };
}

/** Shortest first, then most informative (entropy), then stable discovery order. */
export function rankWitnesses<A, O>(ws: Witness<A, O>[]): Witness<A, O>[] {
  return [...ws].sort((a, b) => a.depth - b.depth || b.entropy - a.entropy || a.order - b.order);
}

/** Re-verifies a witness from scratch with fresh isolated runs. */
export function verifyWitness<S, A, O, P>(adapter: Adapter<S, A, O, P>, candidates: readonly Candidate<P>[], initial: S, actions: readonly A[]) {
  const outcomes = candidates.map((c) => runTrace(adapter, { initial, actions }, c.program).outcome);
  const groups = groupOutcomes(adapter, candidates, outcomes);
  return { groups, disagree: groups.filter((g) => !g.failure).length > 1, outcomes };
}
