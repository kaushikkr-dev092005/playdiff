import type { Case, Observable } from "../../export/assertions.ts";
import { canonicalJson } from "../../engine/canonical.ts";
import { isCandidate, sceneFrom, type XAction, type XObservation, type XShape, type XState } from "./model.ts";

export const xObservable: Observable<XObservation> = {
  paths: () => ["selected"],
  read: (o, p) => (p === "selected" ? [...o.selected].sort() : undefined),
  describePath: () => "selection",
};

const BLUE = "#a5d8ff";
const YELLOW = "#ffec99";
const GREEN = "#b2f2bb";
const PINK = "#ffc9c9";
const BLACK = "#1e1e1e";
const RED = "#e03131";
const NAVY = "#1971c2";
const FOREST = "#2f9e44";

/** The richer example from the feature request. Labels are explanatory only. */
export const FIVE_SHAPES = sceneFrom([
  { label: "R", fill: BLUE, stroke: BLACK },
  { label: "F", fill: BLUE, stroke: RED },
  { label: "S", fill: YELLOW, stroke: BLACK },
  { label: "T", fill: BLUE, stroke: BLACK },
  { label: "D", fill: YELLOW, stroke: RED },
]);

export const probe = (actor = "You"): XAction => ({ type: "selectSimilar", actor });

export type Rule = { id: string; text: string; matches(el: XShape, ref: XShape): boolean };

/** General rules a user may confirm; each computes expectations independently of the policy interpreter. */
export const X_RULES: Rule[] = [
  {
    id: "same-fill-and-outline",
    text: "Similar means the same fill AND the same outline.",
    matches: (e, r) => e.backgroundColor === r.backgroundColor && e.strokeColor === r.strokeColor,
  },
  {
    id: "same-fill-or-outline",
    text: "Similar means the same fill OR the same outline.",
    matches: (e, r) => e.backgroundColor === r.backgroundColor || e.strokeColor === r.strokeColor,
  },
  { id: "same-fill", text: "Similar means the same fill color.", matches: (e, r) => e.backgroundColor === r.backgroundColor },
  { id: "same-outline", text: "Similar means the same outline color.", matches: (e, r) => e.strokeColor === r.strokeColor },
];

/** Independent expectation for a rule, including the native scope restrictions. */
export function expectedSelection(rule: Rule, state: XState): string[] {
  const sel = state.elements.filter((e) => state.selected.includes(e.id));
  if (sel.length !== 1 || !isCandidate(sel[0]!)) return [...state.selected].sort();
  const ref = sel[0]!;
  return state.elements
    .filter((e) => isCandidate(e) && (e.id === ref.id || rule.matches(e, ref)))
    .map((e) => e.id)
    .sort();
}

export function ruleCase(rule: Rule, id: string, label: string, state: XState): Case<XState, XAction> {
  return { id, label, initial: state, actions: [probe()], assertions: [{ path: "selected", expected: expectedSelection(rule, state) }] };
}

export function rulesConsistentWith(state: XState, expected: string[]): Rule[] {
  return X_RULES.filter((r) => canonicalJson(expectedSelection(r, state)) === canonicalJson([...expected].sort()));
}

/**
 * Single-shape-style baseline that any reasonable "similar" passes:
 * identical shapes are selected, shapes that differ in every style are not,
 * locked/deleted/grouped shapes are never selected, and an unsupported
 * selection leaves the selection unchanged.
 */
export function xBaseline(): Case<XState, XAction>[] {
  const same = sceneFrom([
    { label: "R", fill: BLUE, stroke: BLACK },
    { label: "R2", fill: BLUE, stroke: BLACK },
    { label: "R3", fill: BLUE, stroke: BLACK },
  ]);
  const distract = sceneFrom([
    { label: "R", fill: BLUE, stroke: BLACK },
    { label: "Q", fill: YELLOW, stroke: RED },
    { label: "R2", fill: BLUE, stroke: BLACK },
    { label: "P", fill: GREEN, stroke: NAVY },
  ]);
  const restricted = sceneFrom([
    { label: "R", fill: BLUE, stroke: BLACK },
    { label: "L", fill: BLUE, stroke: BLACK, extra: { locked: true } },
    { label: "X", fill: BLUE, stroke: BLACK, extra: { isDeleted: true } },
    { label: "G", fill: BLUE, stroke: BLACK, extra: { groupIds: ["g1"] } },
    { label: "E", fill: BLUE, stroke: BLACK, extra: { type: "ellipse" } },
  ]);
  const two = { ...distract, selected: [distract.elements[0]!.id, distract.elements[2]!.id] };
  const exp = (s: XState, labels: string[]) =>
    s.elements
      .filter((e) => labels.includes(e.label))
      .map((e) => e.id)
      .sort();
  return [
    {
      id: "base-identical",
      label: "identical shapes are all selected",
      initial: same,
      actions: [probe()],
      assertions: [{ path: "selected", expected: exp(same, ["R", "R2", "R3"]) }],
    },
    {
      id: "base-distractors",
      label: "shapes differing in every style are not selected",
      initial: distract,
      actions: [probe()],
      assertions: [{ path: "selected", expected: exp(distract, ["R", "R2"]) }],
    },
    {
      id: "base-restricted",
      label: "locked, deleted, grouped and non-rectangle shapes are never selected",
      initial: restricted,
      actions: [probe()],
      assertions: [{ path: "selected", expected: exp(restricted, ["R"]) }],
    },
    {
      id: "base-unsupported",
      label: "two selected shapes: selection unchanged",
      initial: two,
      actions: [probe()],
      assertions: [{ path: "selected", expected: [...two.selected].sort() }],
    },
  ];
}

/** Seeded ID generator so held-out scenes use fresh, unpredictable IDs. */
export function freshIds(state: XState, seed: number): XState {
  let x = seed >>> 0 || 1;
  const rnd = () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0).toString(36).slice(0, 6);
  };
  const map = new Map(state.elements.map((e) => [e.id, `${rnd()}-${e.label.toLowerCase()}`]));
  return { ...state, elements: state.elements.map((e) => ({ ...e, id: map.get(e.id)! })), selected: state.selected.map((id) => map.get(id) ?? id) };
}

/** Held-out scenes: never shown to synthesis. Expectations come from a confirmed rule. */
export function heldOutScenes(seed = 20261215): { name: string; state: XState }[] {
  const s = (rows: Parameters<typeof sceneFrom>[0], ref = "R") => freshIds(sceneFrom(rows, ref), seed + rows.length * 7 + ref.charCodeAt(0));
  return [
    {
      name: "exact match only",
      state: s([
        { label: "R", fill: GREEN, stroke: NAVY },
        { label: "M", fill: GREEN, stroke: NAVY },
      ]),
    },
    {
      name: "same fill only",
      state: s([
        { label: "R", fill: PINK, stroke: FOREST },
        { label: "F", fill: PINK, stroke: NAVY },
      ]),
    },
    {
      name: "same outline only",
      state: s([
        { label: "R", fill: PINK, stroke: FOREST },
        { label: "O", fill: YELLOW, stroke: FOREST },
      ]),
    },
    {
      name: "neither matches",
      state: s([
        { label: "R", fill: YELLOW, stroke: RED },
        { label: "N", fill: GREEN, stroke: NAVY },
      ]),
    },
    {
      name: "empty selection",
      state: {
        ...s([
          { label: "R", fill: BLUE, stroke: BLACK },
          { label: "M", fill: BLUE, stroke: BLACK },
        ]),
        selected: [],
      },
    },
    {
      name: "locked and deleted twins",
      state: s([
        { label: "R", fill: BLUE, stroke: RED },
        { label: "L", fill: BLUE, stroke: RED, extra: { locked: true } },
        { label: "X", fill: BLUE, stroke: RED, extra: { isDeleted: true } },
        { label: "M", fill: BLUE, stroke: RED },
      ]),
    },
    {
      name: "shuffled order, duplicated match",
      state: s([
        { label: "D", fill: YELLOW, stroke: RED },
        { label: "T", fill: BLUE, stroke: BLACK },
        { label: "F", fill: BLUE, stroke: RED },
        { label: "R", fill: BLUE, stroke: BLACK },
        { label: "T2", fill: BLUE, stroke: BLACK },
        { label: "S", fill: YELLOW, stroke: BLACK },
      ]),
    },
    {
      name: "different reference",
      state: s(
        [
          { label: "R", fill: BLUE, stroke: BLACK },
          { label: "F", fill: BLUE, stroke: RED },
          { label: "S", fill: YELLOW, stroke: BLACK },
          { label: "T", fill: BLUE, stroke: BLACK },
          { label: "D", fill: YELLOW, stroke: RED },
        ],
        "D",
      ),
    },
  ];
}
