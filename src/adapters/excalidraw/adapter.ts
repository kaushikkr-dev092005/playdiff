import type { Adapter } from "../../engine/types.ts";
import { canonicalJson } from "../../engine/canonical.ts";
import { evaluate, type Expr } from "../../policies/language.ts";
import { SIMILAR_LANGUAGE, type SimilarResult } from "./language.ts";
import { colorName, isCandidate, shape, type XAction, type XObservation, type XSpace, type XState } from "./model.ts";

export type SimilarProgram = { kind: "policy"; expr: Expr } | { kind: "native"; name: string; run: (state: Readonly<XState>) => string[] };

export const EXCALIDRAW_ADAPTER_VERSION = "excalidraw-select-similar@1.0.0";

export type XAdapter = Adapter<XState, XAction, XObservation, SimilarProgram> & { space: XSpace };

/** Applies a similarity program the way the native action does: scope check, reference kept, others filtered. */
export function selectSimilar(state: Readonly<XState>, program: SimilarProgram): string[] {
  const selected = state.elements.filter((e) => state.selected.includes(e.id));
  // Unsupported selections leave the selection unchanged (the native action returns false).
  if (selected.length !== 1 || !isCandidate(selected[0]!)) return [...state.selected];
  const reference = selected[0]!;
  if (program.kind === "native") return program.run(state);
  const r = evaluate(SIMILAR_LANGUAGE, program.expr, { reference }) as SimilarResult;
  return state.elements.filter((e) => isCandidate(e) && (e.id === reference.id || r.where(e) === true)).map((e) => e.id);
}

export function createExcalidrawAdapter(space: XSpace): XAdapter {
  const adapter: XAdapter = {
    id: "excalidraw",
    version: EXCALIDRAW_ADAPTER_VERSION,
    space,
    initial: () => {
      const r = shape(1, "R", space.fills[0]!, space.strokes[0]!);
      return { elements: [r], selected: [r.id], nextId: 2 };
    },
    next(state) {
      const out: XAction[] = [];
      for (const backgroundColor of space.fills)
        for (const strokeColor of space.strokes) out.push({ type: "addShape", actor: space.actor, backgroundColor, strokeColor });
      if (state.elements.length > 1) out.push({ type: "selectSimilar", actor: space.actor });
      return out;
    },
    legal(state, a) {
      if (a.type === "select") return a.ids.every((id) => state.elements.some((e) => e.id === id));
      if (a.type === "addShape") return state.elements.length < 12 && /^#[0-9a-f]{6}$/.test(a.backgroundColor) && /^#[0-9a-f]{6}$/.test(a.strokeColor);
      return true;
    },
    step(state, a, program) {
      if (a.type === "addShape") {
        const label = String.fromCharCode(64 + state.nextId); // B, C, ... (labels are explanatory only)
        const el = shape(state.nextId, label, a.backgroundColor, a.strokeColor);
        return { ...state, elements: [...state.elements, el], nextId: state.nextId + 1 };
      }
      if (a.type === "select") return { ...state, selected: [...a.ids] };
      return { ...state, selected: selectSimilar(state, program) };
    },
    observe: (s) => ({ selected: [...s.selected].sort() }),
    canonical: (o) => canonicalJson(o),
    describe(a) {
      if (a.type === "addShape")
        return `${a.actor} add${a.actor === "You" ? "" : "s"} a ${colorName(a.backgroundColor)} rectangle with a ${colorName(a.strokeColor)} outline`;
      if (a.type === "select") return `${a.actor} select${a.actor === "You" ? "" : "s"} ${a.ids.join(", ")}`;
      return `${a.actor} run${a.actor === "You" ? "" : "s"} Select similar`;
    },
    kind: (a) => (a.type === "selectSimilar" ? "probe" : "edit"),
    actionKey: (a) => canonicalJson(a),
    futureKey: (s) => canonicalJson(s),
  };
  return adapter;
}
