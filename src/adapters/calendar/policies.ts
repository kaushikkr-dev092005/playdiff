import type { Expr } from "../../policies/language.ts";
import type { Case } from "../../export/assertions.ts";
import type { CalAction, CalState, Occurrence } from "./model.ts";

export const KEEP_EXCEPTION: Expr = {
  op: "retime",
  to: { op: "if", cond: { op: "isException" }, then: { op: "currentStart" }, else: { op: "later", time: { op: "currentStart" } } },
};
export const SHIFT_EXCEPTION: Expr = { op: "retime", to: { op: "later", time: { op: "currentStart" } } };
export const RESET_EXCEPTION: Expr = { op: "retime", to: { op: "later", time: { op: "seriesStart" } } };

export const CAL_AUTHORED = [
  { id: "A", label: "Version A", assumption: "A meeting someone moved by hand keeps its time.", expr: KEEP_EXCEPTION },
  { id: "B", label: "Version B", assumption: "Every future meeting moves one hour, including ones moved by hand.", expr: SHIFT_EXCEPTION },
  { id: "C", label: "Version C", assumption: "Future meetings snap back to the series, one hour later.", expr: RESET_EXCEPTION },
];

export type CalRuleDef = { id: string; text: string; newStart(o: Occurrence, delta: number): number };
export const CAL_RULES: CalRuleDef[] = [
  { id: "keep-exceptions", text: "Meetings moved by hand keep their time.", newStart: (o, d) => (o.start !== o.seriesStart ? o.start : o.start + d) },
  { id: "shift-everything", text: "Every future meeting moves by the same amount.", newStart: (o, d) => o.start + d },
  { id: "reset-exceptions", text: "Future meetings return to the series time, then move.", newStart: (o, d) => o.seriesStart + d },
];

export function calRuleCase(rule: CalRuleDef, id: string, label: string, initial: CalState, actions: CalAction[]): Case<CalState, CalAction> | null {
  let s = initial;
  for (const a of actions.slice(0, -1)) {
    if (a.type !== "reschedule") return null;
    s = { ...s, occurrences: s.occurrences.map((o) => (o.id === a.id ? { ...o, start: a.start } : o)) };
  }
  const last = actions[actions.length - 1];
  if (!last || last.type !== "shiftFromHere") return null;
  const idx = s.occurrences.findIndex((o) => o.id === last.id);
  return {
    id,
    label,
    initial,
    actions,
    assertions: s.occurrences.map((o, i) => ({ path: `${o.id}.start`, expected: i < idx ? o.start : rule.newStart(o, last.deltaMin) })),
  };
}
