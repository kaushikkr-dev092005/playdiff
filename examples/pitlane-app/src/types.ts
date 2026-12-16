export type Vec = { x: number; y: number };

export type BoardObject = { id: string; label: string; position: Vec; paint: string };

export type Edit =
  | { seq: number; actor: string; objectId: string; field: "position"; value: Vec }
  | { seq: number; actor: string; objectId: string; field: "paint"; value: string };

export type Action =
  | { type: "setPosition"; actor: string; objectId: string; value: Vec }
  | { type: "setPaint"; actor: string; objectId: string; value: string }
  | { type: "undo"; actor: string };

export type BoardState = {
  base: BoardObject[];
  objects: BoardObject[];
  history: Edit[];
  nextSeq: number;
};

export type UndoResult = { kind: "replay"; events: Edit[] } | { kind: "keep" };
