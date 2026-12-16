/**
 * Finite Pitlane Undo benchmark. Prints machine-readable JSON:
 *  - the exhaustive per-depth table measured by the production explorer,
 *  - the shortest A-vs-B witness found in shortest mode, with outcomes.
 * Usage: npm run benchmark [-- --seed 1] [-- --out artifacts/benchmark.json]
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { explore } from "../src/engine/explore.ts";
import { verifyWitness } from "../src/engine/explore.ts";
import { createPitlaneAdapter } from "../src/adapters/pitlane/adapter.ts";
import { DEFAULT_SPACE } from "../src/adapters/pitlane/model.ts";
import { AUTHORED_PAIR, toCandidates } from "../src/adapters/pitlane/policies.ts";
import { runPitlaneBenchmark } from "../src/adapters/pitlane/benchmark.ts";

const args = process.argv.slice(2);
const seed = Number(args[args.indexOf("--seed") + 1] ?? 1) || 1;
const outIdx = args.indexOf("--out");
const out = outIdx >= 0 ? args[outIdx + 1] : undefined;

const bench = runPitlaneBenchmark(DEFAULT_SPACE, seed);
const adapter = createPitlaneAdapter(DEFAULT_SPACE);
const candidates = toCandidates(AUTHORED_PAIR);
const initial = adapter.initial(seed);
const search = explore(adapter, candidates, initial, { mode: "shortest", maxWitnesses: 64 });
const top = search.witnesses[0];
const verified = top ? verifyWitness(adapter, candidates, initial, top.actions) : null;

const report = {
  experiment: "pitlane-undo-finite",
  adapter: bench.adapter,
  seed,
  exhaustive: {
    config: bench.config,
    nodes: bench.stats.nodes,
    editNodes: bench.stats.editNodes,
    probeNodes: bench.stats.probeNodes,
    cutShort: bench.cutShort,
    table: bench.table,
    total: bench.total,
    elapsedMs: Math.round(bench.stats.elapsedMs * 100) / 100,
    hash: bench.hash,
  },
  shortest: {
    candidates: candidates.map((c) => c.id),
    explored: search.stats.nodes,
    editNodes: search.stats.editNodes,
    probeNodes: search.stats.probeNodes,
    firstSeparatingDepth: search.firstSeparatingDepth,
    witnessesAtDepth: search.witnesses.length,
    shortestProven: search.shortestProven,
    cutShort: search.cutShort,
    witness: top
      ? {
          actions: top.actions,
          described: top.actions.map((a) => adapter.describe(a)),
          entropyBits: top.entropy,
          outcomes: verified!.groups.map((g) => ({ candidates: g.candidateIds, observed: g.observed })),
          verifiedFromScratch: verified!.disagree,
        }
      : null,
  },
};

const json = JSON.stringify(report, null, 2);
if (out) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, json + "\n");
}
console.log(json);
