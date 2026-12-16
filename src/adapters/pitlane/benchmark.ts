import { explore, type SearchConfig } from "../../engine/explore.ts";
import { contentHash } from "../../engine/hash.ts";
import { createPitlaneAdapter } from "./adapter.ts";
import { DEFAULT_SPACE, type PitAction, type PitSpace } from "./model.ts";
import { GLOBAL_UNDO, SELECTIVE_UNDO, SNAPSHOT_UNDO } from "./policies.ts";

export type BenchRow = { edits: number; solo: number; twoActor: number; abDiffer: number; allDistinct: number };

/** Runs the finite Undo experiment with the production explorer in exhaustive mode. */
export function runPitlaneBenchmark(space: PitSpace = DEFAULT_SPACE, seed = 1) {
  const adapter = createPitlaneAdapter(space);
  const candidates = [
    { id: "A", label: "global", program: { kind: "policy" as const, expr: GLOBAL_UNDO } },
    { id: "B", label: "snapshot", program: { kind: "policy" as const, expr: SNAPSHOT_UNDO } },
    { id: "C", label: "selective", program: { kind: "policy" as const, expr: SELECTIVE_UNDO } },
  ];
  const config: Partial<SearchConfig> = {
    mode: "exhaustive",
    maxEdits: 4,
    maxProbes: 1,
    probeTerminal: true,
    nodeCap: 100000,
    timeBudgetMs: 60000,
    prune: false,
    recordAll: true,
  };
  // Exhaustive counting must see every history, so separated nodes are also
  // treated as leaves here: probes are terminal, and edits never separate.
  const result = explore(adapter, candidates, adapter.initial(seed), config);
  const probeTraces = result.evaluated.filter((e) => e.probes === 1);
  const rows = new Map<number, BenchRow>();
  for (const t of probeTraces) {
    const edits = t.actions.filter((a) => a.type !== "undo") as Exclude<PitAction, { type: "undo" }>[];
    const n = edits.length;
    if (!rows.has(n)) rows.set(n, { edits: n, solo: 0, twoActor: 0, abDiffer: 0, allDistinct: 0 });
    const r = rows.get(n)!;
    const actors = new Set(edits.map((e) => e.actor));
    if (actors.size === 1) r.solo++;
    else r.twoActor++;
    const groupOf = (id: string) => t.groups.findIndex((g) => g.candidateIds.includes(id));
    if (groupOf("A") !== groupOf("B")) r.abDiffer++;
    if (t.groups.length === 3) r.allDistinct++;
  }
  const table = [...rows.values()].sort((a, b) => a.edits - b.edits);
  const total = table.reduce(
    (acc, r) => ({
      edits: 0,
      solo: acc.solo + r.solo,
      twoActor: acc.twoActor + r.twoActor,
      abDiffer: acc.abDiffer + r.abDiffer,
      allDistinct: acc.allDistinct + r.allDistinct,
    }),
    { edits: 0, solo: 0, twoActor: 0, abDiffer: 0, allDistinct: 0 },
  );
  return {
    adapter: adapter.version,
    seed,
    config,
    space,
    stats: result.stats,
    cutShort: result.cutShort,
    probeTraces: probeTraces.length,
    table,
    total,
    probeTraceRecords: probeTraces,
    describe: (a: PitAction) => adapter.describe(a),
    hash: contentHash({ table, probe: probeTraces.map((p) => ({ a: p.actions, g: p.groups })) }),
  };
}
