import type { Adapter } from "../../engine/types.ts";
import { canonicalJson } from "../../engine/canonical.ts";
import { evaluate, type Expr } from "../../policies/language.ts";
import { UNDO_LANGUAGE, type UndoResult } from "./language.ts";
import {
  FIELDS,
  initialState,
  observe,
  paintName,
  replayEdits,
  sameVec,
  slotName,
  type Edit,
  type PitAction,
  type PitObservation,
  type PitSpace,
  type PitState,
} from "./model.ts";

/** A checked policy program, or a native reducer used only for labeled negative controls. */
export type UndoProgram = { kind: "policy"; expr: Expr } | { kind: "native"; name: string; run: (state: Readonly<PitState>, actor: string) => PitState };

export const PITLANE_ADAPTER_VERSION = "pitlane@1.0.0";

export type PitAdapter = Adapter<PitState, PitAction, PitObservation, UndoProgram> & {
  space: PitSpace;
  presentationScore(actions: readonly PitAction[]): number;
};

export function createPitlaneAdapter(space: PitSpace): PitAdapter {
  const objectIds = new Set(space.objects.map((o) => o.id));
  const paintIds = new Set(space.paints.map((p) => p.id));

  const applyEdit = (state: PitState, action: Exclude<PitAction, { type: "undo" }>): PitState => {
    const edit: Edit =
      action.type === "setPosition"
        ? { seq: state.nextSeq, actor: action.actor, objectId: action.objectId, field: "position", value: { ...action.value } }
        : { seq: state.nextSeq, actor: action.actor, objectId: action.objectId, field: "paint", value: action.value };
    const history = [...state.history, edit];
    return { ...state, history, nextSeq: state.nextSeq + 1, objects: replayEdits(state.base, history) };
  };

  const applyUndo = (state: PitState, actor: string, program: UndoProgram): PitState => {
    if (program.kind === "native") return { ...program.run(state, actor), undos: state.undos + 1 };
    const result = evaluate(UNDO_LANGUAGE, program.expr, { history: state.history, requester: actor }) as UndoResult;
    if (result.kind === "keep") return { ...state, undos: state.undos + 1 };
    // Defensive: a replay may only contain events of the current history, in their original order.
    let cursor = -1;
    for (const e of result.events) {
      const i = state.history.findIndex((h) => h.seq === e.seq);
      if (i <= cursor) throw new Error("policy returned events outside the history or out of order");
      cursor = i;
    }
    return { ...state, history: result.events, objects: replayEdits(state.base, result.events), undos: state.undos + 1 };
  };

  const adapter: PitAdapter = {
    id: "pitlane",
    version: PITLANE_ADAPTER_VERSION,
    space,
    initial: () => initialState(space),
    next(state) {
      const out: PitAction[] = [];
      for (const actor of space.actors) {
        for (const obj of state.objects) {
          if (!objectIds.has(obj.id)) continue;
          for (const field of FIELDS) {
            if (field === "position") {
              const i = space.positionSlots.findIndex((s) => sameVec(s.at, obj.position));
              const target = space.positionSlots[(i + 1) % space.positionSlots.length];
              if (target && !sameVec(target.at, obj.position)) out.push({ type: "setPosition", actor, objectId: obj.id, value: { ...target.at } });
            } else {
              const i = space.paints.findIndex((p) => p.id === obj.paint);
              const target = space.paints[(i + 1) % space.paints.length];
              if (target && target.id !== obj.paint) out.push({ type: "setPaint", actor, objectId: obj.id, value: target.id });
            }
          }
        }
      }
      for (const actor of space.probeActors) if (adapter.legal(state, { type: "undo", actor })) out.push({ type: "undo", actor });
      return out;
    },
    legal(state, action) {
      if (action.type === "undo") return space.probeActors.includes(action.actor) && state.history.some((e) => e.actor === action.actor);
      if (!space.actors.includes(action.actor) || !state.objects.some((o) => o.id === action.objectId)) return false;
      if (action.type === "setPaint") return paintIds.has(action.value);
      const { x, y } = action.value;
      return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x <= space.canvas.width && y <= space.canvas.height;
    },
    step(state, action, program) {
      if (action.type === "undo") return applyUndo(state as PitState, action.actor, program);
      return applyEdit(state as PitState, action);
    },
    observe,
    canonical: (o) => canonicalJson(o),
    describe(action) {
      const obj = space.objects.find((o) => o.id === (action as { objectId?: string }).objectId);
      const name = obj ? `car ${obj.label}` : (action as { objectId?: string }).objectId;
      const s = action.actor === "You" ? "" : "s";
      switch (action.type) {
        case "setPosition":
          return `${action.actor} move${s} ${name} to ${slotName(space, action.value)}`;
        case "setPaint":
          return `${action.actor} paint${s} ${name} ${paintName(space, action.value)}`;
        case "undo":
          return `${action.actor} press${s ? "es" : ""} Undo`;
      }
    },
    kind: (a) => (a.type === "undo" ? "probe" : "edit"),
    actionKey: (a) => canonicalJson(a),
    futureKey: (s) => canonicalJson({ base: s.base, history: s.history, nextSeq: s.nextSeq }),
    /** Presentation-only preference among equally ranked witnesses: more distinct actors and fields. */
    presentationScore(actions) {
      const edits = actions.filter((a) => a.type !== "undo");
      const actors = new Set(edits.map((a) => a.actor)).size;
      const fields = new Set(edits.map((a) => a.type)).size;
      return actors * 10 + fields;
    },
  };
  return adapter;
}
