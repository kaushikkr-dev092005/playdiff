// Undo policy for the Pitlane board.
// Emitted by PlayDiff from a checked policy using fixed templates.
// Policy 1a6dd954ea9d: replay(events: removeAt(from: history, index: lastIndex(where: true)))
import type { Edit, UndoResult } from "./types";

const pd = {
  find(list: readonly Edit[], seq: number | null): number {
    return seq === null ? -1 : list.findIndex((e) => e.seq === seq);
  },
  prefix(list: readonly Edit[], end: number | null): readonly Edit[] {
    const i = pd.find(list, end);
    return i < 0 ? list : list.slice(0, i);
  },
  removeAt(list: readonly Edit[], index: number | null): readonly Edit[] {
    const i = pd.find(list, index);
    return i < 0 ? list : [...list.slice(0, i), ...list.slice(i + 1)];
  },
  lastIndex(list: readonly Edit[], where: (e: Edit) => boolean): number | null {
    for (let i = list.length - 1; i >= 0; i--) if (where(list[i]!)) return list[i]!.seq;
    return null;
  },
  firstIndex(list: readonly Edit[], where: (e: Edit) => boolean): number | null {
    for (const e of list) if (where(e)) return e.seq;
    return null;
  },
  sameField(history: readonly Edit[], seq: number | null, e: Edit): boolean {
    const ref = seq === null ? undefined : history.find((x) => x.seq === seq);
    return !!ref && ref.objectId === e.objectId && ref.field === e.field;
  },
  sameObject(history: readonly Edit[], seq: number | null, e: Edit): boolean {
    const ref = seq === null ? undefined : history.find((x) => x.seq === seq);
    return !!ref && ref.objectId === e.objectId;
  },
  after(seq: number | null, e: Edit): boolean {
    return seq !== null && e.seq > seq;
  },
};

export function undo(history: readonly Edit[], requester: string): UndoResult {
  void requester;
  return ({ kind: "replay", events: [...pd.removeAt(history, pd.lastIndex(history, (it3) => true))] });
}
