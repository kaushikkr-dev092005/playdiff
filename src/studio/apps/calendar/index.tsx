import type { StudioApp } from "../types.ts";
import { calBaseline, calObservable, CALENDAR_ADAPTER_VERSION, createCalendarAdapter } from "../../../adapters/calendar/adapter.ts";
import { CAL_LANGUAGE } from "../../../adapters/calendar/language.ts";
import { CAL_AUTHORED, CAL_RULES, calRuleCase } from "../../../adapters/calendar/policies.ts";
import {
  calInitial,
  DEFAULT_CAL_SPACE,
  fmtDate,
  fmtTime,
  fmtWhen,
  type CalAction,
  type CalObservation,
  type CalSpace,
  type CalState,
} from "../../../adapters/calendar/model.ts";
import { CAL_BASE_PATHS, calExport } from "../../../adapters/calendar/export.ts";
import { validateCalendarInner } from "../../../adapters/calendar/schema.ts";
import { localRepair } from "../../../policies/repair.ts";
import { decisionCase } from "../../flow.ts";
import { canonicalJson } from "../../../engine/canonical.ts";

const raw = import.meta.glob("/examples/calendar-app/**/*.{ts,json}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const baseFiles: Record<string, string> = {};
for (const p of CAL_BASE_PATHS) if (typeof raw[`/examples/calendar-app/${p}`] === "string") baseFiles[p] = raw[`/examples/calendar-app/${p}`]!;

const H0 = 7;
const H1 = 14;

function Week({ state, prev, differing = [], label }: { state: CalState; prev?: CalState | undefined; differing?: string[]; label: string }) {
  const rows = (H1 - H0) * 2;
  return (
    <div className="cal" role="img" aria-label={`${label}: ` + state.occurrences.map((o) => `${o.id} ${fmtWhen(o.start)}`).join("; ")}>
      <div
        className="cal-grid"
        style={{ gridTemplateColumns: `44px repeat(${state.occurrences.length}, 1fr)`, gridTemplateRows: `28px repeat(${rows}, 16px)` }}
      >
        <div />
        {state.occurrences.map((o, i) => (
          <div key={o.id} className="cal-day" style={{ gridColumn: i + 2, gridRow: 1 }}>
            {fmtDate(o.seriesStart)}
          </div>
        ))}
        {Array.from({ length: H1 - H0 }, (_, h) => (
          <div key={h} className="cal-hour mono" style={{ gridColumn: 1, gridRow: `${h * 2 + 2} / span 2` }}>
            {String(H0 + h).padStart(2, "0")}:00
          </div>
        ))}
        {state.occurrences.map((o, i) => {
          const dayStart = Math.floor(o.seriesStart / 1440) * 1440;
          const slot = (t: number) => Math.max(0, Math.min(rows - 1, Math.round((t - dayStart - H0 * 60) / 30)));
          const p = prev?.occurrences.find((x) => x.id === o.id);
          const moved = p && p.start !== o.start;
          const diff = differing.includes(`${o.id}.start`);
          return [
            moved ? (
              <div key={o.id + "g"} className="cal-ghost" style={{ gridColumn: i + 2, gridRow: `${slot(p!.start) + 2} / span 2` }} aria-hidden="true" />
            ) : null,
            <div
              key={o.id}
              className={"cal-event" + (diff ? " differs" : "") + (o.start !== o.seriesStart ? " exception" : "")}
              style={{ gridColumn: i + 2, gridRow: `${slot(o.start) + 2} / span 2` }}
            >
              <span className="mono">{fmtTime(o.start)}</span> {o.id}
              {o.start !== o.seriesStart && <span className="small"> · moved by hand</span>}
            </div>,
          ];
        })}
      </div>
    </div>
  );
}

function WeekEditor({ start, value, onChange }: { start: CalState; value: CalObservation; onChange: (o: CalObservation) => void }) {
  return (
    <div className="cal-editor">
      <Week
        state={{ ...start, occurrences: start.occurrences.map((o) => ({ ...o, start: value.occurrences.find((x) => x.id === o.id)?.start ?? o.start })) }}
        prev={start}
        label="Your expected calendar"
      />
      <div className="editor-controls">
        {start.occurrences.map((o) => {
          const cur = value.occurrences.find((x) => x.id === o.id)!.start;
          const day = Math.floor(o.seriesStart / 1440) * 1440;
          return (
            <label key={o.id} className="field inline">
              <span className="mono small" style={{ width: 120 }}>
                {o.id} · {fmtDate(o.seriesStart)}
              </span>
              <select
                value={cur}
                aria-label={`Expected time for ${o.id}`}
                onChange={(e) => onChange({ occurrences: value.occurrences.map((x) => (x.id === o.id ? { ...x, start: Number(e.target.value) } : x)) })}
              >
                {Array.from({ length: (H1 - H0) * 2 }, (_, k) => day + H0 * 60 + k * 30).map((t) => (
                  <option key={t} value={t}>
                    {fmtTime(t)} UTC
                  </option>
                ))}
              </select>
            </label>
          );
        })}
      </div>
    </div>
  );
}

export const calendarApp: StudioApp<CalState, CalAction, CalObservation, CalSpace> = {
  id: "calendar",
  name: "Calendar",
  summary: "Recurring series · this and future",
  defaultRequirement: "Move this and all future meetings one hour later.",
  probeVerb: "move",
  adapterVersion: CALENDAR_ADAPTER_VERSION,
  defaultSpace: DEFAULT_CAL_SPACE,
  makeAdapter: (space) => createCalendarAdapter(space) as never,
  language: CAL_LANGUAGE,
  authored: CAL_AUTHORED.map((c) => ({ ...c, source: "authored" as const })),
  observable: calObservable,
  searchConfig: { mode: "shortest", maxEdits: 2, maxProbes: 1, probeTerminal: true, nodeCap: 5000, timeBudgetMs: 2000 },
  baseline: (space) => calBaseline(space),
  repair(space, decisions, signal) {
    return localRepair(
      createCalendarAdapter(space) as never,
      calObservable,
      CAL_LANGUAGE,
      [...decisions.map((d) => decisionCase(d) as never), ...calBaseline(space)],
      { maxSize: 8, signal },
    );
  },
  rulesFor(initial, actions, assertions) {
    return CAL_RULES.filter((r) => {
      const c = calRuleCase(r, "x", "x", initial, actions as CalAction[]);
      return !!c && assertions.every((a) => canonicalJson(c.assertions.find((x) => x.path === a.path)?.expected) === canonicalJson(a.expected));
    }).map((r) => ({ id: r.id, text: r.text }));
  },
  formatValue: (_s, _p, v) => (typeof v === "number" ? fmtWhen(v) : "—"),
  pathLabel: (_s, p) => `${p.split(".")[0]} start`,
  correctionStart: (_pre, finals) => finals[0]!,
  Canvas: (p) => <Week state={p.state} prev={p.prev} differing={p.differing ?? []} label={p.label} />,
  Editor: (p) => <WeekEditor start={p.start} value={p.value} onChange={p.onChange} />,
  baseFiles,
  exportFiles: (base, d, expr) => calExport(base, d, expr),
  validateInner: validateCalendarInner,
  baseRoot: "examples/calendar-app",
  freshVariants(space, d) {
    const rule = CAL_RULES.find((r) => r.id === d.rule?.id);
    if (!rule) return [{ name: "Held-out series", error: "Confirm a general rule to score other series; one example does not say what happens elsewhere." }];
    const v = (name: string, sp: CalSpace, acts: (s: CalState) => CalAction[]) => {
      const s = calInitial(sp);
      return { name, space: sp, case: calRuleCase(rule, name, name, s, acts(s))! };
    };
    const five = { ...space, count: 5, hour: 14, firstMonday: "2027-01-04" };
    return [
      v("five meetings, exception two weeks out", five, (s) => [
        { type: "reschedule", actor: "You", id: "occ-4", start: s.occurrences[3]!.seriesStart - 90 },
        { type: "shiftFromHere", actor: "You", id: "occ-2", deltaMin: 60 },
      ]),
      v("move earlier by 30 minutes", five, (s) => [
        { type: "reschedule", actor: "You", id: "occ-5", start: s.occurrences[4]!.seriesStart + 120 },
        { type: "shiftFromHere", actor: "You", id: "occ-3", deltaMin: -30 },
      ]),
      v("no exceptions", five, () => [{ type: "shiftFromHere", actor: "You", id: "occ-1", deltaMin: 60 }]),
    ];
  },
  scopeNote: "UTC only: no time zones, no daylight saving, one weekly series. Past meetings never move.",
};
