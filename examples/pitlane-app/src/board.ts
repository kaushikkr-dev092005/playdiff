import type { Action, BoardObject, BoardState, Edit } from "./types";
import { undo } from "./undo";

/** A shared design board. Edits are absolute assignments with an author. */
export function createBoard(objects: BoardObject[]): BoardState {
  const base = objects.map((o) => ({ ...o, position: { ...o.position } }));
  return { base, objects: replay(base, []), history: [], nextSeq: 1 };
}

export function replay(base: readonly BoardObject[], events: readonly Edit[]): BoardObject[] {
  const objects = base.map((o) => ({ ...o, position: { ...o.position } }));
  for (const e of events) {
    const o = objects.find((x) => x.id === e.objectId);
    if (!o) continue;
    if (e.field === "position") o.position = { ...e.value };
    else o.paint = e.value;
  }
  return objects;
}

export function reduce(state: BoardState, action: Action): BoardState {
  if (action.type === "undo") {
    const result = undo(state.history, action.actor);
    if (result.kind === "keep") return state;
    return { ...state, history: result.events, objects: replay(state.base, result.events) };
  }
  const edit: Edit =
    action.type === "setPosition"
      ? { seq: state.nextSeq, actor: action.actor, objectId: action.objectId, field: "position", value: { ...action.value } }
      : { seq: state.nextSeq, actor: action.actor, objectId: action.objectId, field: "paint", value: action.value };
  const history = [...state.history, edit];
  return { ...state, history, nextSeq: state.nextSeq + 1, objects: replay(state.base, history) };
}

export function run(objects: BoardObject[], actions: readonly Action[]): BoardState {
  return actions.reduce(reduce, createBoard(objects));
}

export function observe(state: BoardState) {
  return {
    objects: [...state.objects]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((o) => ({ id: o.id, position: { ...o.position }, paint: o.paint })),
  };
}
