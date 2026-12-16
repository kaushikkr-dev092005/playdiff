/**
 * Pitlane: a tiny collaborative layout editor. Objects have a position and a
 * paint. Edits are absolute assignments recorded with their author. Undo is
 * the behavior under test and is delegated to an injected policy.
 */

export type Vec = { x: number; y: number };
export type Field = "position" | "paint";
export const FIELDS: readonly Field[] = ["position", "paint"];

export type PitObject = { id: string; label: string; position: Vec; paint: string };

export type Edit =
  | { seq: number; actor: string; objectId: string; field: "position"; value: Vec }
  | { seq: number; actor: string; objectId: string; field: "paint"; value: string };

export type PitAction =
  | { type: "setPosition"; actor: string; objectId: string; value: Vec }
  | { type: "setPaint"; actor: string; objectId: string; value: string }
  | { type: "undo"; actor: string };

export type PitState = {
  base: PitObject[];
  objects: PitObject[];
  history: Edit[];
  nextSeq: number;
  /** Count of undo probes applied, kept for display; not observed. */
  undos: number;
};

export type PitObservation = { objects: { id: string; position: Vec; paint: string }[] };

export type PaintSwatch = { id: string; name: string; hex: string };

/** Bounded action space for search and for the UI composer. */
export type PitSpace = {
  actors: string[];
  probeActors: string[];
  objects: PitObject[];
  positionSlots: { name: string; at: Vec }[];
  paints: PaintSwatch[];
  canvas: { width: number; height: number };
};

export const PALETTE: PaintSwatch[] = [
  { id: "blue", name: "blue", hex: "#2350d8" },
  { id: "orange", name: "orange", hex: "#f2760a" },
  { id: "green", name: "green", hex: "#138a52" },
  { id: "red", name: "red", hex: "#d42f3b" },
  { id: "violet", name: "violet", hex: "#7a3fd1" },
  { id: "yellow", name: "yellow", hex: "#e8b90c" },
];

export const DEFAULT_SPACE: PitSpace = {
  actors: ["You", "Mira"],
  probeActors: ["You"],
  objects: [{ id: "car-07", label: "07", position: { x: 180, y: 200 }, paint: "blue" }],
  positionSlots: [
    { name: "left", at: { x: 180, y: 200 } },
    { name: "right", at: { x: 540, y: 200 } },
  ],
  paints: PALETTE.slice(0, 2),
  canvas: { width: 720, height: 400 },
};

export function sameVec(a: Vec, b: Vec): boolean {
  return a.x === b.x && a.y === b.y;
}

export function initialState(space: PitSpace): PitState {
  const base = space.objects.map((o) => ({ ...o, position: { ...o.position } }));
  return { base, objects: structuredClone(base), history: [], nextSeq: 1, undos: 0 };
}

/** Applies absolute assignments in order to a copy of the base objects. */
export function replayEdits(base: readonly PitObject[], events: readonly Edit[]): PitObject[] {
  const objects = base.map((o) => ({ ...o, position: { ...o.position } }));
  for (const e of events) {
    const o = objects.find((x) => x.id === e.objectId);
    if (!o) continue;
    if (e.field === "position") o.position = { ...e.value };
    else o.paint = e.value;
  }
  return objects;
}

export function observe(state: Readonly<PitState>): PitObservation {
  return {
    objects: [...state.objects]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((o) => ({ id: o.id, position: { x: o.position.x, y: o.position.y }, paint: o.paint })),
  };
}

export function slotName(space: PitSpace, v: Vec): string {
  return space.positionSlots.find((s) => sameVec(s.at, v))?.name ?? `(${v.x}, ${v.y})`;
}

export function paintName(space: PitSpace, id: string): string {
  return space.paints.find((p) => p.id === id)?.name ?? PALETTE.find((p) => p.id === id)?.name ?? id;
}

export function paintHex(id: string): string {
  return PALETTE.find((p) => p.id === id)?.hex ?? "#777777";
}
