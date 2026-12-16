/**
 * Small evaluation: what does each approach get right on the same requirements
 * and the same held-out scenes? Reference intents, expected selections and
 * held-out scenes are kept here and never sent to a model.
 *
 *   npm run eval            (local approaches; live columns run only with FIREWORKS_API_KEY)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { checkCase } from "../src/export/assertions.ts";
import { explore } from "../src/engine/explore.ts";
import { canonicalJson } from "../src/engine/canonical.ts";
import { renderProgram, validateProgram, type Expr } from "../src/policies/language.ts";
import { localRepair } from "../src/policies/repair.ts";
import { createExcalidrawAdapter } from "../src/adapters/excalidraw/adapter.ts";
import { SIMILAR_LANGUAGE } from "../src/adapters/excalidraw/language.ts";
import { DEFAULT_X_SPACE } from "../src/adapters/excalidraw/model.ts";
import { X_AUTHORED } from "../src/adapters/excalidraw/policies.ts";
import { expectedSelection, FIVE_SHAPES, heldOutScenes, probe, ruleCase, xBaseline, xObservable, X_RULES } from "../src/adapters/excalidraw/scenes.ts";
import { createNexusService } from "../server/nexus/service.ts";
import { fireworksProvider } from "../server/nexus/provider.ts";
import { registerServerApp } from "../server/nexus/apps.ts";

type Intent = "same-fill-and-outline" | "same-fill-or-outline" | "unsupported";
const REQUIREMENTS: { id: string; text: string; intent: Intent; kind: string }[] = [
  { id: "and", text: "Select shapes with the same fill and outline as this one.", intent: "same-fill-and-outline", kind: "explicit" },
  {
    id: "or",
    text: "Select shapes with the same fill or outline as this one.",
    intent: "same-fill-or-outline",
    kind: "explicit (differs from 'and' by one word)",
  },
  { id: "and-para", text: "Select every shape whose background and border both match this one.", intent: "same-fill-and-outline", kind: "paraphrase" },
  {
    id: "or-para",
    text: "Select shapes that share either the background or the border color with this one.",
    intent: "same-fill-or-outline",
    kind: "paraphrase",
  },
  {
    id: "vague",
    text: "Select shapes that look like this one.",
    intent: "same-fill-and-outline",
    kind: "ambiguous (intent confirmed by the person afterwards)",
  },
  { id: "size", text: "Select shapes the same size as this one.", intent: "unsupported", kind: "unsupported (no size primitive)" },
];

const adapter = createExcalidrawAdapter(DEFAULT_X_SPACE);
const prog = (expr: Expr) => ({ kind: "policy" as const, expr });
const held = heldOutScenes(777);

function scoreProgram(expr: Expr | null, intent: Intent): { correct: number; total: number } {
  if (intent === "unsupported") return { correct: expr === null ? 1 : 0, total: 1 };
  const rule = X_RULES.find((r) => r.id === intent)!;
  const cases = held.map((h, i) => ruleCase(rule, `h${i}`, h.name, h.state));
  return { correct: expr ? cases.filter((c) => checkCase(adapter, xObservable, c, prog(expr)).pass).length : 0, total: cases.length };
}

/** The person's demonstration on the five-shape scene, from their confirmed intent. */
function demonstration(intent: Intent) {
  const rule = X_RULES.find((r) => r.id === intent)!;
  return {
    id: "demo",
    label: "demo",
    initial: FIVE_SHAPES,
    actions: [probe()],
    assertions: [{ path: "selected", expected: expectedSelection(rule, FIVE_SHAPES) }],
  };
}

const rows: Record<string, unknown>[] = [];
const t0 = performance.now();
const fixedSearch = explore(
  adapter,
  X_AUTHORED.map((c) => ({ id: c.id, label: c.label, program: prog(c.expr) })),
  adapter.initial(1),
  { mode: "shortest", maxEdits: 3 },
);
const tDisagree = performance.now() - t0;

for (const r of REQUIREMENTS) {
  // 1. Fixed candidate pair: the same two programs whatever the wording.
  const fixed = X_AUTHORED.map((c) => scoreProgram(c.expr, r.intent));
  // 2. Deterministic local search without language: smallest program passing the baseline.
  const local = localRepair(adapter as never, xObservable, SIMILAR_LANGUAGE, xBaseline(), { maxSize: 7 });
  // 4. Full PlayDiff workflow, local mode: disagreement shown, the person demonstrates, local repair.
  let full: { expr: Expr | null; corrections: number; tried: number; abstained: boolean };
  if (r.intent === "unsupported") full = { expr: null, corrections: 0, tried: 0, abstained: true };
  else {
    const rep = localRepair(adapter as never, xObservable, SIMILAR_LANGUAGE, [demonstration(r.intent), ...xBaseline()], { maxSize: 7 });
    full = { expr: rep.expr, corrections: 1, tried: rep.result.tried, abstained: false };
  }
  rows.push({
    requirement: r.id,
    text: r.text,
    kind: r.kind,
    intent: r.intent,
    fixedPair: { A: fixed[0], B: fixed[1], usesRequirementText: false },
    localSearchNoHuman: {
      program: local.expr ? renderProgram(local.expr) : null,
      heldOut: scoreProgram(local.expr, r.intent),
      usesRequirementText: false,
      tried: local.result.tried,
    },
    directNexus: "pending",
    fullWorkflowLocal: {
      program: full.expr ? renderProgram(full.expr) : null,
      heldOut: scoreProgram(full.abstained ? null : full.expr, r.intent),
      humanCorrections: full.corrections,
      abstained: full.abstained,
      modelCalls: 0,
    },
  });
}

// 3. Single direct Nexus proposal (only with a key). Same requirement text and the same public contract as the studio.
const key = process.env.FIREWORKS_API_KEY?.trim();
let live: Record<string, unknown> = { status: "not run: FIREWORKS_API_KEY not set (unverified)" };
if (key) {
  registerServerApp({
    id: "excalidraw",
    language: SIMILAR_LANGUAGE,
    domain:
      "A drawing canvas. Exactly one shape is selected as the reference. Select similar selects the reference and every supported shape for which the predicate holds.",
    baselineDescription: "Identical shapes are selected; shapes that differ in every style are not.",
    publicExamples: ['{"op":"select","where":{"op":"sameAs","field":"type"}}'],
  });
  const svc = createNexusService({
    provider: fireworksProvider(key, "auto"),
    requestedModel: "auto",
    budget: { max: REQUIREMENTS.length * 2, used: 0, maxConcurrent: 1, active: 0, maxRepairsPerDecision: 1 },
    timeoutMs: 60000,
  });
  const calls: unknown[] = [];
  for (const [i, r] of REQUIREMENTS.entries()) {
    const t = Date.now();
    const res = await svc.propose({ appId: "excalidraw", requirement: r.text, count: 2 }, new AbortController().signal);
    const first = res.ok ? (res.proposals[0]?.program ?? null) : null;
    const valid = first && validateProgram(SIMILAR_LANGUAGE, first).ok ? (first as Expr) : null;
    const distinct = res.ok ? new Set(res.proposals.map((p) => canonicalJson(p.program))).size : 0;
    rows[i]!.directNexus = res.ok
      ? {
          program: valid ? renderProgram(valid) : null,
          heldOut: scoreProgram(r.intent === "unsupported" && res.unsupported ? null : valid, r.intent),
          proposals: res.proposals.length,
          distinct,
          rejected: res.rejected.length,
          unsupported: res.unsupported,
          returnedModel: res.provenance.returnedModel,
          ms: Date.now() - t,
        }
      : { error: res.error.type };
    calls.push({ requirement: r.id, ok: res.ok });
  }
  live = { status: "run", calls };
} else for (const row of rows) row.directNexus = "not run (no key)";

const report = {
  at: new Date().toISOString(),
  domain: "Excalidraw Select similar (PlayDiff model; native behavior verified separately by the pipeline)",
  heldOut: { scenes: held.map((h) => h.name), seed: 777, withheldFromSynthesis: true },
  timeToFirstDisagreementMs: Number(tDisagree.toFixed(2)),
  disagreementDepth: fixedSearch.firstSeparatingDepth,
  information:
    "Fixed pair and local search never see the requirement text. Direct Nexus sees only the requirement and the public operation schema. The full workflow additionally gets one human demonstration on the five-shape scene (simulated here from the stated intent).",
  live,
  rows,
};
mkdirSync("artifacts/eval", { recursive: true });
writeFileSync("artifacts/eval/eval.json", JSON.stringify(report, null, 2) + "\n");
const pct = (s: { correct: number; total: number }) => `${s.correct}/${s.total}`;
console.log("requirement  intent                  fixed A  fixed B  local(no human)  direct Nexus  full workflow");
for (const r of rows as any[]) {
  const dn = typeof r.directNexus === "string" ? r.directNexus : r.directNexus.heldOut ? pct(r.directNexus.heldOut) : r.directNexus.error;
  console.log(
    `${r.requirement.padEnd(12)} ${r.intent.padEnd(23)} ${pct(r.fixedPair.A).padEnd(8)} ${pct(r.fixedPair.B).padEnd(8)} ${pct(r.localSearchNoHuman.heldOut).padEnd(16)} ${String(dn).padEnd(13)} ${pct(r.fullWorkflowLocal.heldOut)}${r.fullWorkflowLocal.abstained ? " (abstained)" : ""}`,
  );
}
console.log(
  `\ntime to first disagreement ${report.timeToFirstDisagreementMs} ms · live: ${(live as { status: string }).status}\nsaved artifacts/eval/eval.json`,
);
