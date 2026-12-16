import type { Expr, Language, OpSpec } from "../../policies/language.ts";
import type { Edit } from "./model.ts";

/**
 * Approved Undo primitives for Pitlane.
 *
 * Index values are stable event identities (the event's `seq`), never array
 * offsets. An index located in one list therefore cannot remove a different
 * event from another list. A missing index is `null`; `prefix` and
 * `removeAt` treat `null`, or an index not present in their list, as
 * "no change". Undo with nothing to undo is therefore a no-op.
 */

export type UndoCtx = { history: readonly Edit[]; requester: string };
export type Index = number | null;
export type UndoResult = { kind: "replay"; events: Edit[] } | { kind: "keep" };

type Pred = (e: Edit) => unknown;
const truthy = (v: unknown) => v === true;

const historyDefault: Expr = { op: "history" };

function find(list: readonly Edit[], seq: Index): number {
  return seq === null ? -1 : list.findIndex((e) => e.seq === seq);
}

function at(ctx: UndoCtx, seq: Index): Edit | undefined {
  return seq === null ? undefined : ctx.history.find((e) => e.seq === seq);
}

const ops: OpSpec<UndoCtx>[] = [
  {
    op: "replay",
    result: "Result",
    doc: "Rebuild the document by replaying these absolute edits, in order, from the initial state. They become the new history.",
    args: { events: { kind: "expr", type: "Events" } },
    eval: (a) => ({ kind: "replay", events: [...(a.events as Edit[])] }),
    emit: (a) => `({ kind: "replay", events: [...${a.events}] })`,
  },
  {
    op: "keep",
    result: "Result",
    doc: "Leave the document and history unchanged.",
    args: {},
    eval: () => ({ kind: "keep" }),
    emit: () => `({ kind: "keep" })`,
  },
  {
    op: "history",
    result: "Events",
    doc: "All recorded edits, oldest first.",
    args: {},
    eval: (_a, env) => env.ctx.history,
    emit: () => "history",
  },
  {
    op: "prefix",
    result: "Events",
    doc: "Events strictly before the given event. Unchanged when the index is missing or not in the list.",
    args: { from: { kind: "expr", type: "Events" }, end: { kind: "expr", type: "Index" } },
    eval: (a) => {
      const list = a.from as Edit[];
      const i = find(list, a.end as Index);
      return i < 0 ? list : list.slice(0, i);
    },
    emit: (a) => `pd.prefix(${a.from}, ${a.end})`,
  },
  {
    op: "removeAt",
    result: "Events",
    doc: "The list without the given event. Unchanged when the index is missing or not in the list.",
    args: { from: { kind: "expr", type: "Events" }, index: { kind: "expr", type: "Index" } },
    eval: (a) => {
      const list = a.from as Edit[];
      const i = find(list, a.index as Index);
      return i < 0 ? list : [...list.slice(0, i), ...list.slice(i + 1)];
    },
    emit: (a) => `pd.removeAt(${a.from}, ${a.index})`,
  },
  {
    op: "filter",
    result: "Events",
    doc: "Events for which the predicate holds, order preserved.",
    args: { from: { kind: "expr", type: "Events" }, where: { kind: "fn", type: "Bool", itemType: "Event" } },
    eval: (a, env) =>
      (a.from as Edit[]).filter((e) => {
        env.tick();
        return truthy((a.where as Pred)(e));
      }),
    emit: (a) => `${a.from}.filter(${a.where})`,
  },
  {
    op: "lastIndex",
    result: "Index",
    doc: "Identity of the most recent event matching the predicate, or missing.",
    args: {
      from: { kind: "expr", type: "Events", optional: true, defaultExpr: historyDefault },
      where: { kind: "fn", type: "Bool", itemType: "Event" },
    },
    eval: (a, env) => {
      const list = a.from as Edit[];
      for (let i = list.length - 1; i >= 0; i--) {
        env.tick();
        if (truthy((a.where as Pred)(list[i]!))) return list[i]!.seq;
      }
      return null;
    },
    emit: (a) => `pd.lastIndex(${a.from}, ${a.where})`,
  },
  {
    op: "firstIndex",
    result: "Index",
    doc: "Identity of the oldest event matching the predicate, or missing.",
    args: {
      from: { kind: "expr", type: "Events", optional: true, defaultExpr: historyDefault },
      where: { kind: "fn", type: "Bool", itemType: "Event" },
    },
    eval: (a, env) => {
      for (const e of a.from as Edit[]) {
        env.tick();
        if (truthy((a.where as Pred)(e))) return e.seq;
      }
      return null;
    },
    emit: (a) => `pd.firstIndex(${a.from}, ${a.where})`,
  },
  {
    op: "found",
    result: "Bool",
    doc: "Whether an index exists.",
    args: { index: { kind: "expr", type: "Index" } },
    eval: (a) => a.index !== null,
    emit: (a) => `(${a.index} !== null)`,
  },
  {
    op: "exists",
    result: "Bool",
    doc: "Whether any event in the list matches the predicate.",
    args: {
      from: { kind: "expr", type: "Events", optional: true, defaultExpr: historyDefault },
      where: { kind: "fn", type: "Bool", itemType: "Event" },
    },
    eval: (a) => (a.from as Edit[]).some((e) => truthy((a.where as Pred)(e))),
    emit: (a) => `${a.from}.some(${a.where})`,
  },
  {
    op: "actorIsRequester",
    result: "Bool",
    itemType: "Event",
    doc: "The event was made by the person who pressed Undo.",
    args: {},
    eval: (_a, env) => (env.item as Edit).actor === env.ctx.requester,
    emit: (_a, s) => `(${s.itemVar}.actor === requester)`,
  },
  {
    op: "fieldIs",
    result: "Bool",
    itemType: "Event",
    doc: "The event assigns the named field.",
    args: { field: { kind: "enum", values: ["position", "paint"] } },
    eval: (a, env) => (env.item as Edit).field === a.field,
    emit: (a, s) => `(${s.itemVar}.field === ${a.field})`,
  },
  {
    op: "sameFieldAs",
    result: "Bool",
    itemType: "Event",
    doc: "The event assigns the same object and field as the indexed event. False when the index is missing.",
    args: { index: { kind: "expr", type: "Index" } },
    eval: (a, env) => {
      const ref = at(env.ctx, a.index as Index);
      const e = env.item as Edit;
      return !!ref && ref.objectId === e.objectId && ref.field === e.field;
    },
    emit: (a, s) => `pd.sameField(history, ${a.index}, ${s.itemVar})`,
  },
  {
    op: "sameObjectAs",
    result: "Bool",
    itemType: "Event",
    doc: "The event targets the same object as the indexed event. False when the index is missing.",
    args: { index: { kind: "expr", type: "Index" } },
    eval: (a, env) => {
      const ref = at(env.ctx, a.index as Index);
      return !!ref && ref.objectId === (env.item as Edit).objectId;
    },
    emit: (a, s) => `pd.sameObject(history, ${a.index}, ${s.itemVar})`,
  },
  {
    op: "after",
    result: "Bool",
    itemType: "Event",
    doc: "The event was recorded after the indexed event. False when the index is missing.",
    args: { index: { kind: "expr", type: "Index" } },
    eval: (a, env) => a.index !== null && (env.item as Edit).seq > (a.index as number),
    emit: (a, s) => `pd.after(${a.index}, ${s.itemVar})`,
  },
  {
    op: "isEvent",
    result: "Bool",
    itemType: "Event",
    doc: "The event is the indexed event. False when the index is missing.",
    args: { index: { kind: "expr", type: "Index" } },
    eval: (a, env) => a.index !== null && (env.item as Edit).seq === a.index,
    emit: (a, s) => `(${s.itemVar}.seq === ${a.index})`,
  },
];

export const UNDO_LANGUAGE: Language<UndoCtx> = {
  id: "pitlane.undo",
  version: "1.0.0",
  rootType: "Result",
  ops,
  limits: { maxDepth: 12, maxNodes: 40, maxOps: 20000 },
};

/** Fixed helper prelude used by emitted reducers. Mirrors the interpreter semantics above. */
export const UNDO_PRELUDE = `const pd = {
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
};`;
