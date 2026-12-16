import type { Language, OpSpec } from "../../policies/language.ts";
import type { Occurrence } from "./model.ts";

/**
 * Approved primitives: for each occurrence from the chosen one onward, a
 * program computes the new start from the occurrence's current start, its
 * series start, whether it was rescheduled by hand, and the requested delta.
 * Past occurrences are never passed to the program.
 */
export type CalCtx = { deltaMin: number };
export type CalRule = { kind: "retime"; to: (o: Occurrence) => unknown };

const ops: OpSpec<CalCtx>[] = [
  {
    op: "retime",
    result: "Rule",
    doc: "For this and every later occurrence, compute its new start time.",
    args: { to: { kind: "fn", type: "Time", itemType: "Occurrence" } },
    eval: (a) => ({ kind: "retime", to: a.to }),
    emit: (a) => a.to!,
  },
  {
    op: "currentStart",
    result: "Time",
    itemType: "Occurrence",
    doc: "Where the occurrence is now.",
    args: {},
    eval: (_a, env) => (env.item as Occurrence).start,
    emit: (_a, s) => `${s.itemVar}.start`,
  },
  {
    op: "seriesStart",
    result: "Time",
    itemType: "Occurrence",
    doc: "Where the series rule puts it, ignoring manual changes.",
    args: {},
    eval: (_a, env) => (env.item as Occurrence).seriesStart,
    emit: (_a, s) => `${s.itemVar}.seriesStart`,
  },
  {
    op: "later",
    result: "Time",
    doc: "A time moved by the requested amount.",
    args: { time: { kind: "expr", type: "Time" } },
    eval: (a, env) => (a.time as number) + env.ctx.deltaMin,
    emit: (a) => `(${a.time} + deltaMin)`,
  },
  {
    op: "isException",
    result: "Bool",
    itemType: "Occurrence",
    doc: "Someone moved this occurrence by hand (current start differs from the series start).",
    args: {},
    eval: (_a, env) => (env.item as Occurrence).start !== (env.item as Occurrence).seriesStart,
    emit: (_a, s) => `(${s.itemVar}.start !== ${s.itemVar}.seriesStart)`,
  },
];

export const CAL_LANGUAGE: Language<CalCtx> = {
  id: "calendar.shiftFuture",
  version: "1.0.0",
  rootType: "Rule",
  ops,
  limits: { maxDepth: 8, maxNodes: 20, maxOps: 2000 },
};
