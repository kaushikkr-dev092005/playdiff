import type { Assertion, Case, Observable } from "../../export/assertions.ts";
import { canonicalJson } from "../../engine/canonical.ts";
import { replayEdits, type Edit, type PitAction, type PitObservation, type PitSpace, type PitState, type Vec } from "./model.ts";
import { createPitlaneAdapter } from "./adapter.ts";

export const pitObservable: Observable<PitObservation> = {
  paths: (o) => o.objects.flatMap((x) => [`${x.id}.position`, `${x.id}.paint`]),
  read(o, path) {
    const dot = path.lastIndexOf(".");
    const id = path.slice(0, dot);
    const field = path.slice(dot + 1);
    const obj = o.objects.find((x) => x.id === id);
    if (!obj) return undefined;
    if (field === "position") return obj.position;
    if (field === "paint") return obj.paint;
    return undefined;
  },
  describePath(path) {
    const dot = path.lastIndexOf(".");
    return `${path.slice(0, dot)} ${path.slice(dot + 1)}`;
  },
};

/** Applies edit actions without any Undo policy (Undo is not allowed here). */
export function recordEdits(initial: PitState, actions: readonly PitAction[]): Edit[] {
  const history: Edit[] = [];
  let seq = initial.nextSeq;
  for (const a of actions) {
    if (a.type === "undo") throw new Error("recordEdits: undo is not an edit");
    history.push(
      a.type === "setPosition"
        ? { seq: seq++, actor: a.actor, objectId: a.objectId, field: "position", value: { ...a.value } }
        : { seq: seq++, actor: a.actor, objectId: a.objectId, field: "paint", value: a.value },
    );
  }
  return [...initial.history, ...history];
}

function assertionsFor(objects: { id: string; position: Vec; paint: string }[]): Assertion[] {
  return objects.flatMap((o) => [
    { path: `${o.id}.position`, expected: { ...o.position } },
    { path: `${o.id}.paint`, expected: o.paint },
  ]);
}

/**
 * Documented single-user baseline: when one person edits alone and presses
 * Undo, the board returns to exactly how it was before their last edit.
 * Expected values come from replaying the recorded edits minus the last one;
 * no Undo policy is consulted.
 */
export function baselineCases(space: PitSpace, maxEdits = 4): Case<PitState, PitAction>[] {
  const actor = space.probeActors[0]!;
  const solo = createPitlaneAdapter({ ...space, actors: [actor] });
  const out: Case<PitState, PitAction>[] = [];
  const initial = solo.initial(1);
  const rec = (state: PitState, actions: PitAction[]) => {
    if (actions.length > 0) {
      const history = recordEdits(initial, actions);
      const expected = replayEdits(initial.base, history.slice(0, -1));
      out.push({
        id: `baseline-${out.length + 1}`,
        label: actions.map((a) => solo.describe(a)).join(", ") + ", Undo",
        initial,
        actions: [...actions, { type: "undo", actor }],
        assertions: assertionsFor(expected),
      });
    }
    if (actions.length === maxEdits) return;
    for (const a of solo.next(state)) {
      if (a.type === "undo") continue;
      rec(solo.step(state, a, { kind: "policy", expr: { op: "keep" } }), [...actions, a]);
    }
  };
  rec(initial, []);
  return out;
}

/** General rules a user may explicitly confirm. Each computes expectations independently of any policy. */
export type PitRule = {
  id: string;
  text: string;
  expected(initial: PitState, actions: readonly PitAction[]): { id: string; position: Vec; paint: string }[] | null;
};

function splitAtFinalUndo(actions: readonly PitAction[]) {
  const last = actions[actions.length - 1];
  if (!last || last.type !== "undo" || actions.slice(0, -1).some((a) => a.type === "undo")) return null;
  return { edits: actions.slice(0, -1), requester: last.actor };
}

export const PIT_RULES: PitRule[] = [
  {
    id: "undo-own-latest-keep-others",
    text: "Undo removes only my latest edit and keeps later edits by others.",
    expected(initial, actions) {
      const s = splitAtFinalUndo(actions);
      if (!s) return null;
      const h = recordEdits(initial, s.edits);
      let i = h.length - 1;
      while (i >= 0 && h[i]!.actor !== s.requester) i--;
      return replayEdits(initial.base, i < 0 ? h : [...h.slice(0, i), ...h.slice(i + 1)]);
    },
  },
  {
    id: "undo-latest-anyone",
    text: "Undo reverts the latest edit on the board, whoever made it.",
    expected(initial, actions) {
      const s = splitAtFinalUndo(actions);
      if (!s) return null;
      return replayEdits(initial.base, recordEdits(initial, s.edits).slice(0, -1));
    },
  },
  {
    id: "undo-to-before-my-latest",
    text: "Undo restores the board to how it was just before my latest edit.",
    expected(initial, actions) {
      const s = splitAtFinalUndo(actions);
      if (!s) return null;
      const h = recordEdits(initial, s.edits);
      let i = h.length - 1;
      while (i >= 0 && h[i]!.actor !== s.requester) i--;
      return replayEdits(initial.base, i < 0 ? h : h.slice(0, i));
    },
  },
];

/** Rules consistent with an approved example on the selected fields. Offered, never applied automatically. */
export function consistentRules(initial: PitState, actions: readonly PitAction[], assertions: readonly Assertion[]): PitRule[] {
  return PIT_RULES.filter((r) => {
    const objs = r.expected(initial, actions);
    if (!objs) return false;
    const o: PitObservation = { objects: objs.map((x) => ({ id: x.id, position: x.position, paint: x.paint })) };
    return assertions.every((a) => canonicalJson(pitObservable.read(o, a.path) ?? null) === canonicalJson(a.expected));
  });
}

export function ruleCase(rule: PitRule, id: string, label: string, initial: PitState, actions: PitAction[]): Case<PitState, PitAction> | null {
  const objs = rule.expected(initial, actions);
  if (!objs) return null;
  return { id, label, initial, actions, assertions: assertionsFor(objs) };
}
