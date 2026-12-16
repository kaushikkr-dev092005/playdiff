import type { Adapter } from "../../engine/types.ts";
import { canonicalJson } from "../../engine/canonical.ts";
import type { Case, Observable } from "../../export/assertions.ts";
import { evaluate, type Expr } from "../../policies/language.ts";
import { CAL_LANGUAGE, type CalRule } from "./language.ts";
import { calInitial, fmtWhen, type CalAction, type CalObservation, type CalSpace, type CalState, type Occurrence } from "./model.ts";

export type CalProgram = { kind: "policy"; expr: Expr };
export const CALENDAR_ADAPTER_VERSION = "calendar@1.0.0";

export function shiftFuture(state: CalState, fromId: string, deltaMin: number, expr: Expr): CalState {
  const idx = state.occurrences.findIndex((o) => o.id === fromId);
  if (idx < 0) return state;
  const rule = evaluate(CAL_LANGUAGE, expr, { deltaMin }) as CalRule;
  return {
    ...state,
    occurrences: state.occurrences.map((o, i) => {
      if (i < idx) return o; // past meetings are preserved
      const start = rule.to(o);
      if (typeof start !== "number" || !Number.isInteger(start)) throw new Error("rule produced a non-integer time");
      return { ...o, start, seriesStart: o.seriesStart + deltaMin };
    }),
  };
}

export function createCalendarAdapter(space: CalSpace): Adapter<CalState, CalAction, CalObservation, CalProgram> {
  return {
    id: "calendar",
    version: CALENDAR_ADAPTER_VERSION,
    initial: () => calInitial(space),
    next(s) {
      const out: CalAction[] = [];
      // Manual exceptions are explored on meetings after the one the shift starts from.
      for (const o of s.occurrences.slice(space.shiftFrom))
        for (const by of space.rescheduleBy)
          if (o.start === o.seriesStart) out.push({ type: "reschedule", actor: space.actor, id: o.id, start: o.seriesStart + by });
      const from = s.occurrences[space.shiftFrom - 1];
      if (from) out.push({ type: "shiftFromHere", actor: space.actor, id: from.id, deltaMin: space.deltaMin });
      return out;
    },
    legal(s, a) {
      if (!s.occurrences.some((o) => o.id === a.id)) return false;
      if (a.type === "reschedule") return Number.isInteger(a.start) && Math.abs(a.start - s.occurrences.find((o) => o.id === a.id)!.seriesStart) <= 24 * 60;
      return Number.isInteger(a.deltaMin) && Math.abs(a.deltaMin) <= 12 * 60;
    },
    step(s, a, p) {
      if (a.type === "reschedule") return { ...s, occurrences: s.occurrences.map((o) => (o.id === a.id ? { ...o, start: a.start } : o)) };
      return shiftFuture(s, a.id, a.deltaMin, p.expr);
    },
    observe: (s) => ({ occurrences: s.occurrences.map((o: Occurrence) => ({ id: o.id, start: o.start })) }),
    canonical: (o) => canonicalJson(o),
    describe(a) {
      if (a.type === "reschedule") return `${a.actor} move${a.actor === "You" ? "" : "s"} ${a.id} to ${fmtWhen(a.start)}`;
      return `${a.actor} move${a.actor === "You" ? "" : "s"} ${a.id} and all future meetings ${a.deltaMin / 60} h later`;
    },
    kind: (a) => (a.type === "shiftFromHere" ? "probe" : "edit"),
    actionKey: (a) => canonicalJson(a),
    futureKey: (s) => canonicalJson(s),
  };
}

export const calObservable: Observable<CalObservation> = {
  paths: (o) => o.occurrences.map((x) => `${x.id}.start`),
  read: (o, p) => o.occurrences.find((x) => x.id === p.slice(0, p.lastIndexOf(".")))?.start,
  describePath: (p) => p,
};

/** Baseline: with no manual exceptions all interpretations agree; past meetings never move. Expectations computed directly. */
export function calBaseline(space: CalSpace): Case<CalState, CalAction>[] {
  const s = calInitial(space);
  const from = s.occurrences[space.shiftFrom - 1]!;
  const expected = s.occurrences.map((o, i) => ({ path: `${o.id}.start`, expected: i < space.shiftFrom - 1 ? o.start : o.start + space.deltaMin }));
  const first = s.occurrences[0]!;
  const fromFirst = s.occurrences.map((o) => ({ path: `${o.id}.start`, expected: o.start + space.deltaMin }));
  return [
    {
      id: "cal-plain",
      label: "no exceptions: this and later meetings move",
      initial: s,
      actions: [{ type: "shiftFromHere", actor: space.actor, id: from.id, deltaMin: space.deltaMin }],
      assertions: expected,
    },
    {
      id: "cal-from-first",
      label: "from the first meeting: everything moves",
      initial: s,
      actions: [{ type: "shiftFromHere", actor: space.actor, id: first.id, deltaMin: space.deltaMin }],
      assertions: fromFirst,
    },
  ];
}
