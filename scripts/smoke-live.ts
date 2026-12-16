/**
 * Opt-in live smoke test against Fireworks (model "auto"). Synthetic input,
 * at most 3 calls. Never part of CI. Prints sanitized provenance only.
 *   FIREWORKS_API_KEY=... npm run smoke:live
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createNexusService } from "../server/nexus/service.ts";
import { fireworksProvider } from "../server/nexus/provider.ts";
import { explore } from "../src/engine/explore.ts";
import { createPitlaneAdapter } from "../src/adapters/pitlane/adapter.ts";
import { DEFAULT_SPACE } from "../src/adapters/pitlane/model.ts";
import { baselineCases, pitObservable } from "../src/adapters/pitlane/checks.ts";
import { checkAll } from "../src/export/assertions.ts";
import { contentHash } from "../src/engine/hash.ts";

const key = process.env.FIREWORKS_API_KEY?.trim();
if (!key) {
  console.log("UNVERIFIED: FIREWORKS_API_KEY is not set in this environment. No live call was made.");
  process.exit(2);
}
const model = process.env.PLAYDIFF_MODEL?.trim() || "auto";
const svc = createNexusService({
  provider: fireworksProvider(key, model),
  requestedModel: model,
  budget: { max: 3, used: 0, maxConcurrent: 1, active: 0, maxRepairsPerDecision: 1 },
  timeoutMs: 60000,
});
const t = Date.now();
const r = await svc.propose({ appId: "pitlane", requirement: "Add Undo to my shared design board.", count: 3 }, new AbortController().signal);
const out: Record<string, unknown> = { at: new Date().toISOString(), requestedModel: model, wallMs: Date.now() - t };
if (!r.ok) {
  out.result = { ok: false, error: r.error, provenance: r.provenance ?? null };
} else {
  const adapter = createPitlaneAdapter(DEFAULT_SPACE);
  const base = baselineCases(DEFAULT_SPACE);
  const cands = r.proposals.map((p, i) => ({ id: String.fromCharCode(65 + i), label: p.assumption, program: { kind: "policy" as const, expr: p.program } }));
  const baseline = cands.map((c) => ({
    id: c.id,
    hash: contentHash(c.program.expr).slice(0, 12),
    baselinePass: checkAll(adapter, pitObservable, base, c.program).pass,
    assumption: c.label,
  }));
  const passing = cands.filter((_, i) => baseline[i]!.baselinePass);
  const search = passing.length >= 2 ? explore(adapter, passing, adapter.initial(1), { mode: "shortest" }) : null;
  out.result = {
    ok: true,
    provenance: r.provenance,
    proposals: baseline,
    rejected: r.rejected,
    unsupported: r.unsupported,
    disagreement: search
      ? { depth: search.firstSeparatingDepth, explored: search.stats.nodes, witness: search.witnesses[0]?.actions.map((a) => adapter.describe(a)) ?? null }
      : "fewer than two baseline-passing proposals",
  };
}
mkdirSync("artifacts/live", { recursive: true });
const file = `artifacts/live/smoke-${out.at as string}.json`.replace(/:/g, "-");
writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 2));
console.log(`saved ${file}`);
process.exit((out.result as { ok: boolean }).ok ? 0 : 1);
