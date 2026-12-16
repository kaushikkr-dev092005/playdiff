import type { StudioApp } from "../types.ts";
import { createPitlaneAdapter, PITLANE_ADAPTER_VERSION } from "../../../adapters/pitlane/adapter.ts";
import {
  DEFAULT_SPACE,
  paintName,
  slotName,
  type PitAction,
  type PitObservation,
  type PitSpace,
  type PitState,
  type Vec,
} from "../../../adapters/pitlane/model.ts";
import { UNDO_LANGUAGE } from "../../../adapters/pitlane/language.ts";
import { AUTHORED_PAIR } from "../../../adapters/pitlane/policies.ts";
import { baselineCases, consistentRules, pitObservable } from "../../../adapters/pitlane/checks.ts";
import { repairLocally } from "../../../adapters/pitlane/session.ts";
import { buildPitlaneExport, PITLANE_BASE_PATHS } from "../../../adapters/pitlane/export.ts";
import { validatePitInner } from "../../../adapters/pitlane/schema.ts";
import { actorColor, PitlaneCanvas, PitlaneEditor } from "./PitlaneCanvas.tsx";
import { PitlaneBreakPanel } from "./BreakPanel.tsx";
import { PitlaneChallengePanel } from "./ChallengePanel.tsx";

const raw = import.meta.glob("/examples/pitlane-app/**/*.{ts,json}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const baseFiles: Record<string, string> = {};
for (const p of PITLANE_BASE_PATHS) {
  const v = raw[`/examples/pitlane-app/${p}`];
  if (typeof v === "string") baseFiles[p] = v;
}

export const pitlaneApp: StudioApp<PitState, PitAction, PitObservation, PitSpace> = {
  id: "pitlane",
  name: "Pitlane",
  summary: "Shared layout editor · Undo",
  defaultRequirement: "Add Undo to my shared design board.",
  probeVerb: "Undo",
  adapterVersion: PITLANE_ADAPTER_VERSION,
  defaultSpace: DEFAULT_SPACE,
  makeAdapter: (space) => createPitlaneAdapter(space) as never,
  language: UNDO_LANGUAGE,
  authored: AUTHORED_PAIR.map((p) => ({ ...p, source: "authored" as const })),
  observable: pitObservable,
  searchConfig: { mode: "shortest", maxEdits: 4, maxProbes: 1, probeTerminal: true, nodeCap: 20000, timeBudgetMs: 3000 },
  baseline: (space) => baselineCases(space, 4),
  repair(space, decisions, signal) {
    const r = repairLocally(space, decisions, { signal });
    return { result: r.result, constraints: r.constraints, expr: r.proposal?.expr ?? null };
  },
  rulesFor: (initial, actions, assertions) => consistentRules(initial, actions, assertions).map((r) => ({ id: r.id, text: r.text })),
  formatValue(space, path, value) {
    if (path.endsWith(".position")) return slotName(space, value as Vec);
    if (path.endsWith(".paint")) return paintName(space, value as string);
    return JSON.stringify(value);
  },
  pathLabel(space, path) {
    const dot = path.lastIndexOf(".");
    const id = path.slice(0, dot);
    const obj = space.objects.find((o) => o.id === id);
    const field = path.slice(dot + 1);
    return `${obj ? `car ${obj.label}` : id} ${field}`;
  },
  authorOf(state, path) {
    const dot = path.lastIndexOf(".");
    const id = path.slice(0, dot);
    const field = path.slice(dot + 1);
    for (let i = state.history.length - 1; i >= 0; i--) {
      const e = state.history[i]!;
      if (e.objectId === id && e.field === field) return e.actor;
    }
    return null;
  },
  presentationScore: (actions) => createPitlaneAdapter(DEFAULT_SPACE).presentationScore(actions),
  Canvas: (p) => <PitlaneCanvas {...p} />,
  Editor: (p) => <PitlaneEditor {...p} />,
  baseFiles,
  exportFiles(base, d, expr) {
    const e = buildPitlaneExport(base, d, expr);
    return { patch: e.patch, patchHash: e.patchHash, test: e.test, manifest: e.manifest, staleBase: e.staleBase, policyModule: e.undoModule };
  },
  validateInner: validatePitInner,
  baseRoot: "examples/pitlane-app",
  actorColor: (space, actor) => actorColor(space, actor),
  BreakPanel: (p) => <PitlaneBreakPanel {...p} />,
  ChallengePanel: (p) => <PitlaneChallengePanel {...p} />,
};
