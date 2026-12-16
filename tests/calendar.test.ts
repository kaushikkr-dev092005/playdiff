import { describe, expect, it } from "vitest";
import { explore } from "../src/engine/explore.ts";
import { checkCase } from "../src/export/assertions.ts";
import { calInitial, DEFAULT_CAL_SPACE, fmtTime, type CalAction } from "../src/adapters/calendar/model.ts";
import { calBaseline, calObservable, createCalendarAdapter } from "../src/adapters/calendar/adapter.ts";
import { CAL_LANGUAGE } from "../src/adapters/calendar/language.ts";
import { CAL_AUTHORED, CAL_RULES, calRuleCase } from "../src/adapters/calendar/policies.ts";
import { localRepair } from "../src/policies/repair.ts";
import { canonicalJson } from "../src/engine/canonical.ts";

const adapter = createCalendarAdapter(DEFAULT_CAL_SPACE);
const prog = (expr: unknown) => ({ kind: "policy" as const, expr: expr as never });
const cands = CAL_AUTHORED.map((c) => ({ id: c.id, label: c.label, program: prog(c.expr) }));

describe("Calendar: move this and all future meetings one hour later", () => {
  it("all three pass the baseline", () => {
    for (const c of CAL_AUTHORED)
      for (const b of calBaseline(DEFAULT_CAL_SPACE)) expect(checkCase(adapter, calObservable, b, prog(c.expr)).pass, `${c.id} ${b.id}`).toBe(true);
  });

  it("discovers the 11:00 exception and three distinct answers: 11:00, 12:00, 10:00", () => {
    const r = explore(adapter, cands, adapter.initial(1), { mode: "shortest", maxEdits: 2 });
    expect(r.firstSeparatingDepth).toBe(2);
    const w = r.witnesses[0]!;
    expect(w.entropy).toBeCloseTo(Math.log2(3));
    expect(w.actions.map((a) => adapter.describe(a))).toEqual(["You move occ-3 to Mon 12-21 11:00 UTC", "You move occ-2 and all future meetings 1 h later"]);
    const third = Object.fromEntries(w.groups.flatMap((g) => g.candidateIds.map((id) => [id, fmtTime(g.observed!.occurrences[2]!.start)])));
    expect(third).toEqual({ A: "11:00", B: "12:00", C: "10:00" });
    const firstUnchanged = w.groups.every((g) => g.observed!.occurrences[0]!.start === calInitial().occurrences[0]!.start);
    expect(firstUnchanged).toBe(true);
  });

  it("local repair recovers each rule from one demonstration", () => {
    const s = calInitial();
    const actions: CalAction[] = [
      { type: "reschedule", actor: "You", id: "occ-3", start: s.occurrences[2]!.seriesStart + 120 },
      { type: "shiftFromHere", actor: "You", id: "occ-2", deltaMin: 60 },
    ];
    for (const rule of CAL_RULES) {
      const c = calRuleCase(rule, "d", "d", s, actions)!;
      const r = localRepair(adapter, calObservable, CAL_LANGUAGE, [c, ...calBaseline(DEFAULT_CAL_SPACE)], { maxSize: 8 });
      expect(r.expr, rule.id).not.toBeNull();
      const expected = CAL_AUTHORED[CAL_RULES.indexOf(rule)]!.expr;
      // Same behavior as the reference interpretation on a fresh 5-meeting series.
      const space5 = { ...DEFAULT_CAL_SPACE, count: 5 };
      const a5 = createCalendarAdapter(space5);
      const s5 = calInitial(space5);
      const acts: CalAction[] = [
        { type: "reschedule", actor: "You", id: "occ-4", start: s5.occurrences[3]!.seriesStart - 90 },
        { type: "shiftFromHere", actor: "You", id: "occ-2", deltaMin: -30 },
      ];
      const run = (e: unknown) => a5.observe(acts.reduce((st, a) => a5.step(st, a, prog(e)), s5));
      expect(canonicalJson(run(r.expr))).toBe(canonicalJson(run(expected)));
    }
  });
});
