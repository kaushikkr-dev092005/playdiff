import type { Expr } from "../../policies/language.ts";
import type { Candidate } from "../../engine/types.ts";
import type { UndoProgram } from "./adapter.ts";
import { replayEdits, type PitState } from "./model.ts";

/** Authored reference interpretations of "Add Undo to my shared design board". */
export const GLOBAL_UNDO: Expr = {
  op: "replay",
  events: { op: "removeAt", from: { op: "history" }, index: { op: "lastIndex", where: { op: "true" } } },
};

export const SNAPSHOT_UNDO: Expr = {
  op: "replay",
  events: { op: "prefix", from: { op: "history" }, end: { op: "lastIndex", where: { op: "actorIsRequester" } } },
};

export const SELECTIVE_UNDO: Expr = {
  op: "replay",
  events: { op: "removeAt", from: { op: "history" }, index: { op: "lastIndex", where: { op: "actorIsRequester" } } },
};

export type AuthoredPolicy = { id: string; label: string; assumption: string; expr: Expr };

export const AUTHORED_PAIR: AuthoredPolicy[] = [
  {
    id: "A",
    label: "Version A",
    assumption: "Undo reverts the latest edit on the board, whoever made it.",
    expr: GLOBAL_UNDO,
  },
  {
    id: "B",
    label: "Version B",
    assumption: "Undo restores the board to how it was just before my latest edit.",
    expr: SNAPSHOT_UNDO,
  },
];

export function toCandidates(ps: readonly { id: string; label: string; expr: Expr }[]): Candidate<UndoProgram>[] {
  return ps.map((p) => ({ id: p.id, label: p.label, program: { kind: "policy", expr: p.expr } }));
}

/**
 * Labeled negative control: a hardcoded reducer that fits the opening frame
 * (first object ends at the first position slot with the second paint) and
 * ignores history. It must fail fresh inputs.
 */
export function constantImpostor(position: { x: number; y: number }, paint: string): Candidate<UndoProgram> {
  return {
    id: "impostor",
    label: "Hardcoded impostor (negative control)",
    program: {
      kind: "native",
      name: "constant-left-orange",
      run: (state: Readonly<PitState>): PitState => {
        const objects = replayEdits(state.base, state.history).map((o, i) => (i === 0 ? { ...o, position: { ...position }, paint } : o));
        return { ...state, objects } as PitState;
      },
    },
  };
}
