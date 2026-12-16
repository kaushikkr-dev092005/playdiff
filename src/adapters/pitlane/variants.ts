import type { Assertion, Case } from "../../export/assertions.ts";
import { checkCase } from "../../export/assertions.ts";
import type { Candidate } from "../../engine/types.ts";
import { createPitlaneAdapter, type UndoProgram } from "./adapter.ts";
import { PALETTE, type PitAction, type PitSpace, type PitState, type Vec } from "./model.ts";
import { pitObservable, ruleCase, type PitRule } from "./checks.ts";

/**
 * "Try to break my choice": fresh inputs that were never shown to synthesis.
 * Renamings (actors, object IDs, mirrored or shifted coordinates, palette
 * swaps) are applied to the trace AND to the approved expectation, so they
 * need no extra assumption. Structural changes (order, unrelated edits) only
 * get expectations from a rule the user explicitly confirmed.
 */
export type BreakParams = {
  actors: Record<string, string>;
  objectIds: Record<string, string>;
  mirror: boolean;
  shift: Vec;
  paints: Record<string, string>;
  othersFirst: boolean;
  unrelatedEdit: boolean;
};

export type VariantCase = { space: PitSpace; case: Case<PitState, PitAction>; needsRule: boolean };

export function identityParams(): BreakParams {
  return { actors: {}, objectIds: {}, mirror: false, shift: { x: 0, y: 0 }, paints: {}, othersFirst: false, unrelatedEdit: false };
}

export function mapVec(space: PitSpace, p: BreakParams, v: Vec): Vec {
  const x = p.mirror ? space.canvas.width - v.x : v.x;
  return { x: x + p.shift.x, y: v.y + p.shift.y };
}

/** Applies the renaming part of the params to space, initial state, actions and assertions. */
export function relabel(space: PitSpace, initial: PitState, actions: readonly PitAction[], assertions: readonly Assertion[], p: BreakParams) {
  const actor = (a: string) => p.actors[a] ?? a;
  const oid = (id: string) => p.objectIds[id] ?? id;
  const paint = (c: string) => p.paints[c] ?? c;
  const vec = (v: Vec) => mapVec(space, p, v);
  const mapObj = <T extends { id: string; position: Vec; paint: string }>(o: T): T => ({
    ...o,
    id: oid(o.id),
    position: vec(o.position),
    paint: paint(o.paint),
  });
  const paintIds = [...new Set([...space.paints.map((x) => paint(x.id))])];
  const newSpace: PitSpace = {
    ...space,
    actors: space.actors.map(actor),
    probeActors: space.probeActors.map(actor),
    objects: space.objects.map(mapObj),
    positionSlots: space.positionSlots.map((s) => ({ name: s.name, at: vec(s.at) })),
    paints: paintIds.map((id) => PALETTE.find((x) => x.id === id) ?? { id, name: id, hex: "#777777" }),
  };
  const newInitial: PitState = { ...initial, base: initial.base.map(mapObj), objects: initial.objects.map(mapObj), history: [] };
  const newActions: PitAction[] = actions.map((a) =>
    a.type === "undo"
      ? { type: "undo", actor: actor(a.actor) }
      : a.type === "setPosition"
        ? { ...a, actor: actor(a.actor), objectId: oid(a.objectId), value: vec(a.value) }
        : { ...a, actor: actor(a.actor), objectId: oid(a.objectId), value: paint(a.value) },
  );
  const newAssertions: Assertion[] = assertions.map((as) => {
    const dot = as.path.lastIndexOf(".");
    const id = oid(as.path.slice(0, dot));
    const field = as.path.slice(dot + 1);
    const expected = field === "position" ? vec(as.expected as Vec) : paint(as.expected as string);
    return { path: `${id}.${field}`, expected };
  });
  return { space: newSpace, initial: newInitial, actions: newActions, assertions: newAssertions };
}

export function describeParams(space: PitSpace, p: BreakParams): string {
  const parts: string[] = [];
  const ren = Object.entries(p.actors).filter(([a, b]) => a !== b);
  if (ren.length) parts.push("actors " + ren.map(([a, b]) => `${a}→${b}`).join(", "));
  const ids = Object.entries(p.objectIds).filter(([a, b]) => a !== b);
  if (ids.length) parts.push("object " + ids.map(([a, b]) => `${a}→${b}`).join(", "));
  if (p.mirror) parts.push("left/right mirrored");
  if (p.shift.x || p.shift.y) parts.push(`shifted by (${p.shift.x}, ${p.shift.y})`);
  const pal = Object.entries(p.paints).filter(([a, b]) => a !== b);
  if (pal.length) parts.push("paint " + pal.map(([a, b]) => `${a}→${b}`).join(", "));
  if (p.othersFirst) parts.push("other actor edits first");
  if (p.unrelatedEdit) parts.push("unrelated edit on a second object");
  void space;
  return parts.length ? parts.join("; ") : "original inputs";
}

/** Builds a fresh case from the approved decision under the given params. */
export function buildVariant(
  space: PitSpace,
  initial: PitState,
  actions: readonly PitAction[],
  assertions: readonly Assertion[],
  p: BreakParams,
  rule: PitRule | null,
  id: string,
): VariantCase | { error: string } {
  const structural = p.othersFirst || p.unrelatedEdit;
  if (structural && !rule) return { error: "Reordering or adding edits changes the question. Confirm a general rule first." };
  const r = relabel(space, initial, actions, assertions, p);
  if (!structural) {
    return {
      space: r.space,
      needsRule: false,
      case: { id, label: describeParams(space, p), initial: r.initial, actions: r.actions, assertions: r.assertions },
    };
  }
  let acts = [...r.actions];
  let sp = r.space;
  let init = r.initial;
  const undo = acts[acts.length - 1];
  if (!undo || undo.type !== "undo") return { error: "The trace must end with Undo." };
  const requester = undo.actor;
  if (p.othersFirst) {
    const edits = acts.slice(0, -1);
    const others = edits.filter((a) => a.actor !== requester);
    const mine = edits.filter((a) => a.actor === requester);
    acts = [...others, ...mine, undo];
  }
  if (p.unrelatedEdit) {
    const other = sp.actors.find((a) => a !== requester) ?? requester;
    const first = sp.objects[0]!;
    const extraId = uniqueId(sp, "extra");
    const extra = {
      id: extraId,
      label: "X",
      position: { x: first.position.x, y: Math.min(sp.canvas.height - 40, first.position.y + 130) },
      paint: sp.paints[0]!.id,
    };
    sp = { ...sp, objects: [...sp.objects, extra] };
    init = { ...init, base: [...init.base, extra], objects: [...init.objects, extra] };
    const target = sp.paints.find((c) => c.id !== extra.paint)?.id ?? extra.paint;
    const insertAt = Math.max(0, acts.length - 1);
    acts = [...acts.slice(0, insertAt), { type: "setPaint", actor: other, objectId: extraId, value: target }, ...acts.slice(insertAt)];
  }
  const c = ruleCase(rule!, id, describeParams(space, p) + ` (rule: ${rule!.text})`, init, acts);
  if (!c) return { error: "The confirmed rule does not apply to this trace." };
  return { space: sp, needsRule: true, case: c };
}

function uniqueId(space: PitSpace, base: string): string {
  let id = base;
  let n = 2;
  while (space.objects.some((o) => o.id === id)) id = `${base}-${n++}`;
  return id;
}

/** Default battery of held-out variants for a decision. */
export function defaultBattery(space: PitSpace, rule: PitRule | null): { name: string; params: BreakParams }[] {
  const [a0, a1] = space.actors;
  const firstObj = space.objects[0]!;
  const used = new Set(space.paints.map((x) => x.id));
  const fresh = PALETTE.filter((x) => !used.has(x.id));
  const paintSwap: Record<string, string> = {};
  space.paints.forEach((x, i) => {
    if (fresh[i]) paintSwap[x.id] = fresh[i]!.id;
  });
  const base = identityParams();
  const list: { name: string; params: BreakParams }[] = [
    { name: "Renamed actors", params: { ...base, actors: { [a0!]: "Ana", ...(a1 ? { [a1]: "Kofi" } : {}) } } },
    { name: "New object ID", params: { ...base, objectIds: { [firstObj.id]: firstObj.id + "-b" } } },
    { name: "Left and right reversed", params: { ...base, mirror: true } },
    { name: "Different colors", params: { ...base, paints: paintSwap } },
    {
      name: "Everything changed at once",
      params: {
        ...base,
        actors: { [a0!]: "Ana", ...(a1 ? { [a1]: "Kofi" } : {}) },
        objectIds: { [firstObj.id]: "kart-3" },
        mirror: true,
        shift: { x: 0, y: 40 },
        paints: paintSwap,
      },
    },
  ];
  if (rule) {
    list.push({ name: "Other person edits first", params: { ...base, othersFirst: true } });
    list.push({ name: "Unrelated edit in between", params: { ...base, unrelatedEdit: true } });
  }
  return list;
}

export type VariantRun = {
  name: string;
  label: string;
  error?: string;
  results: { candidateId: string; pass: boolean; status: string; failures: { path: string; expected: unknown; observed: unknown }[]; reason?: string }[];
  case?: Case<PitState, PitAction>;
  space?: PitSpace;
};

export function runVariant(v: VariantCase, name: string, candidates: readonly Candidate<UndoProgram>[]): VariantRun {
  const adapter = createPitlaneAdapter(v.space);
  return {
    name,
    label: v.case.label,
    case: v.case,
    space: v.space,
    results: candidates.map((c) => {
      const r = checkCase(adapter, pitObservable, v.case, c.program);
      return { candidateId: c.id, pass: r.pass, status: r.status, failures: r.failures, ...(r.reason ? { reason: r.reason } : {}) };
    }),
  };
}
