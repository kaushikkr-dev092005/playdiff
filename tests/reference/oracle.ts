/**
 * Independent reference oracle for the finite Pitlane Undo experiment.
 * It deliberately imports nothing from src/: no explorer, reducer or policy
 * interpreter. Everything here is written from the experiment's prose.
 *
 * Initial state: one blue object at left. Each edit picks an actor (You, Mira)
 * and a field (position, paint) and sets that field to its opposite value at
 * recording time, recording the resulting absolute value. Every sequence of
 * length 1..4 is enumerated; only those with at least one edit by You are kept;
 * exactly one Undo by You is appended. Only final position and color are compared.
 */

export type OActor = "You" | "Mira";
export type OField = "position" | "paint";
export type OEdit = { actor: OActor; field: OField; value: string };
export type OView = { position: string; paint: string };

export const O_INITIAL: OView = { position: "left", paint: "blue" };
const OPPOSITE: Record<string, string> = { left: "right", right: "left", blue: "orange", orange: "blue" };
export const O_CHOICES: { actor: OActor; field: OField }[] = [
  { actor: "You", field: "position" },
  { actor: "You", field: "paint" },
  { actor: "Mira", field: "position" },
  { actor: "Mira", field: "paint" },
];

export function oApply(view: OView, edits: readonly OEdit[]): OView {
  const v = { ...view };
  for (const e of edits) v[e.field] = e.value;
  return v;
}

/** Records choices into absolute edits using the state at recording time. */
export function oRecord(choices: readonly { actor: OActor; field: OField }[]): OEdit[] {
  const edits: OEdit[] = [];
  let view = { ...O_INITIAL };
  for (const c of choices) {
    const value = OPPOSITE[view[c.field]]!;
    edits.push({ actor: c.actor, field: c.field, value });
    view = oApply(view, [edits[edits.length - 1]!]);
  }
  return edits;
}

function lastYou(edits: readonly OEdit[]): number {
  for (let i = edits.length - 1; i >= 0; i--) if (edits[i]!.actor === "You") return i;
  return -1;
}

/** A: global undo replays all edits except the final edit. */
export function oGlobal(edits: readonly OEdit[]): OView {
  return oApply(O_INITIAL, edits.slice(0, -1));
}
/** B: snapshot undo replays the prefix strictly before your most recent edit. */
export function oSnapshot(edits: readonly OEdit[]): OView {
  const i = lastYou(edits);
  return oApply(O_INITIAL, i < 0 ? edits : edits.slice(0, i));
}
/** C: selective undo removes only your most recent edit and replays the rest in order. */
export function oSelective(edits: readonly OEdit[]): OView {
  const i = lastYou(edits);
  return oApply(O_INITIAL, i < 0 ? edits : [...edits.slice(0, i), ...edits.slice(i + 1)]);
}

export type OTrace = { choices: { actor: OActor; field: OField }[]; edits: OEdit[]; solo: boolean };

export function oEnumerate(maxEdits = 4): OTrace[] {
  const out: OTrace[] = [];
  const rec = (prefix: { actor: OActor; field: OField }[]) => {
    if (prefix.length > 0) {
      const edits = oRecord(prefix);
      if (edits.some((e) => e.actor === "You")) out.push({ choices: prefix, edits, solo: edits.every((e) => e.actor === "You") });
    }
    if (prefix.length === maxEdits) return;
    for (const c of O_CHOICES) rec([...prefix, c]);
  };
  rec([]);
  return out;
}

const same = (a: OView, b: OView) => a.position === b.position && a.paint === b.paint;

export function oTable(maxEdits = 4) {
  const rows = new Map<number, { solo: number; twoActor: number; abDiffer: number; allDistinct: number }>();
  for (let n = 1; n <= maxEdits; n++) rows.set(n, { solo: 0, twoActor: 0, abDiffer: 0, allDistinct: 0 });
  for (const t of oEnumerate(maxEdits)) {
    const r = rows.get(t.edits.length)!;
    if (t.solo) r.solo++;
    else r.twoActor++;
    const a = oGlobal(t.edits);
    const b = oSnapshot(t.edits);
    const c = oSelective(t.edits);
    if (!same(a, b)) r.abDiffer++;
    if (!same(a, b) && !same(a, c) && !same(b, c)) r.allDistinct++;
  }
  return rows;
}

/** Expected state for a solo trace is the independent pre-final snapshot. */
export function oSoloExpected(edits: readonly OEdit[]): OView {
  return oApply(O_INITIAL, edits.slice(0, -1));
}
