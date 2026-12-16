/**
 * PlayDiff model of the part of Excalidraw that "Select similar" touches:
 * a flat scene of shapes and the current selection. This model is a
 * prediction only. The upstream editor is the source of truth; every
 * prediction is checked against the real editor before it is trusted.
 */

export type XShape = {
  id: string;
  label: string;
  type: "rectangle" | "ellipse" | "diamond";
  x: number;
  y: number;
  width: number;
  height: number;
  backgroundColor: string;
  strokeColor: string;
  fillStyle: "solid" | "hachure" | "cross-hatch";
  opacity: number;
  strokeWidth: number;
  locked: boolean;
  isDeleted: boolean;
  groupIds: string[];
};

export type XState = { elements: XShape[]; selected: string[]; nextId: number };

export type XAction =
  | { type: "addShape"; actor: string; backgroundColor: string; strokeColor: string }
  | { type: "select"; actor: string; ids: string[] }
  | { type: "selectSimilar"; actor: string };

export type XObservation = { selected: string[] };

export const FILLS = [
  { id: "#a5d8ff", name: "blue" },
  { id: "#ffec99", name: "yellow" },
  { id: "#b2f2bb", name: "green" },
  { id: "#ffc9c9", name: "pink" },
];
export const STROKES = [
  { id: "#1e1e1e", name: "black" },
  { id: "#e03131", name: "red" },
  { id: "#1971c2", name: "navy" },
  { id: "#2f9e44", name: "forest" },
];

export function colorName(hex: string): string {
  return FILLS.find((f) => f.id === hex)?.name ?? STROKES.find((s) => s.id === hex)?.name ?? hex;
}

export type XSpace = { fills: string[]; strokes: string[]; actor: string };

export const DEFAULT_X_SPACE: XSpace = { fills: ["#a5d8ff", "#ffec99"], strokes: ["#1e1e1e", "#e03131"], actor: "You" };

export function shape(i: number, label: string, backgroundColor: string, strokeColor: string, extra: Partial<XShape> = {}): XShape {
  return {
    id: `el-${i}`,
    label,
    type: "rectangle",
    x: 40 + (i - 1) * 140,
    y: 80,
    width: 100,
    height: 70,
    backgroundColor,
    strokeColor,
    fillStyle: "solid",
    opacity: 100,
    strokeWidth: 2,
    locked: false,
    isDeleted: false,
    groupIds: [],
    ...extra,
  };
}

/** Initial state: a single reference rectangle R (blue fill, black outline), selected. */
export function xInitial(space: XSpace = DEFAULT_X_SPACE): XState {
  const r = shape(1, "R", space.fills[0]!, space.strokes[0]!);
  return { elements: [r], selected: [r.id], nextId: 2 };
}

/** Shapes "Select similar" may reason about in this version (mirrors the native action's scope check). */
export function isCandidate(s: XShape): boolean {
  return !s.isDeleted && !s.locked && s.type === "rectangle" && s.groupIds.length === 0 && s.fillStyle === "solid" && s.opacity === 100;
}

export function sceneFrom(rows: { label: string; fill: string; stroke: string; extra?: Partial<XShape> }[], selectedLabel = "R"): XState {
  const elements = rows.map((r, i) => shape(i + 1, r.label, r.fill, r.stroke, r.extra));
  const sel = elements.find((e) => e.label === selectedLabel);
  return { elements, selected: sel ? [sel.id] : [], nextId: elements.length + 1 };
}
