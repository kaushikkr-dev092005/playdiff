import { useMemo, useState } from "react";
import type { BreakPanelProps, StudioCandidate } from "../types.ts";
import { PALETTE, paintName, slotName, type PitAction, type PitSpace, type PitState, type Vec } from "../../../adapters/pitlane/model.ts";
import { buildVariant, defaultBattery, identityParams, runVariant, type BreakParams, type VariantRun } from "../../../adapters/pitlane/variants.ts";
import { PIT_RULES } from "../../../adapters/pitlane/checks.ts";
import { constantImpostor } from "../../../adapters/pitlane/policies.ts";
import { createPitlaneAdapter, type UndoProgram } from "../../../adapters/pitlane/adapter.ts";
import { runTrace } from "../../../engine/execute.ts";
import type { Candidate } from "../../../engine/types.ts";
import { Section } from "../../parts.tsx";
import { ActionComposer } from "./ActionComposer.tsx";

function engine(c: StudioCandidate): Candidate<UndoProgram> {
  return { id: c.id, label: c.label, program: { kind: "policy", expr: c.expr } };
}

function fmt(space: PitSpace, path: string, v: unknown) {
  if (path.endsWith(".position")) return slotName(space, v as Vec);
  return paintName(space, String(v));
}

export function PitlaneBreakPanel(props: BreakPanelProps<PitSpace>) {
  const { space, decision, implementation, others, ruleConfirmed } = props;
  const initial = decision.initial as PitState;
  const actions = decision.actions as PitAction[];
  const rule = ruleConfirmed ? (PIT_RULES.find((r) => r.id === decision.rule?.id) ?? null) : null;
  const [a0, a1] = space.actors;
  const obj = space.objects[0]!;
  const [names, setNames] = useState<Record<string, string>>({ [a0!]: "Ana", ...(a1 ? { [a1]: "Kofi" } : {}) });
  const [objectId, setObjectId] = useState(obj.id + "-b");
  const [mirror, setMirror] = useState(true);
  const [shiftY, setShiftY] = useState(0);
  const [paints, setPaints] = useState<Record<string, string>>(() => {
    const used = new Set(space.paints.map((p) => p.id));
    const fresh = PALETTE.filter((p) => !used.has(p.id));
    return Object.fromEntries(space.paints.map((p, i) => [p.id, fresh[i]?.id ?? p.id]));
  });
  const [othersFirst, setOthersFirst] = useState(false);
  const [unrelated, setUnrelated] = useState(false);
  const [runs, setRuns] = useState<VariantRun[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{
    actions: PitAction[];
    rows: { id: string; label: string; summary: string; pass: boolean | null }[];
    note: string;
  } | null>(null);

  const impostorPaint = decision.assertions.find((a) => a.path.endsWith(".paint"))?.expected as string | undefined;
  const impostorPos = decision.assertions.find((a) => a.path.endsWith(".position"))?.expected as Vec | undefined;
  const cands = useMemo(() => {
    const list: Candidate<UndoProgram>[] = [engine(implementation), ...others.map(engine)];
    if (impostorPaint && impostorPos) list.push(constantImpostor(impostorPos, impostorPaint));
    return list;
  }, [implementation, others, impostorPaint, impostorPos]);

  const params = (): BreakParams => ({
    ...identityParams(),
    actors: names,
    objectIds: objectId && objectId !== obj.id ? { [obj.id]: objectId } : {},
    mirror,
    shift: { x: 0, y: shiftY },
    paints,
    othersFirst,
    unrelatedEdit: unrelated,
  });

  const validate = (p: BreakParams): string | null => {
    const ns = Object.values(p.actors);
    if (ns.some((x) => !/^[\p{L}\p{N} _.'-]{1,24}$/u.test(x))) return "Names: 1–24 letters, numbers, spaces or . _ ' -";
    if (new Set(ns).size !== ns.length) return "Each person needs a different name.";
    if (objectId && !/^[A-Za-z0-9_-]{1,32}$/.test(objectId)) return "Object ID: letters, numbers, _ and - only.";
    const ps = Object.values(p.paints);
    if (new Set(ps).size !== ps.length) return "Pick a different color for each original color.";
    if (Math.abs(shiftY) > 120) return "Vertical shift must stay within ±120.";
    return null;
  };

  const runOne = () => {
    const p = params();
    const err = validate(p);
    if (err) return setError(err);
    const v = buildVariant(space, initial, actions, decision.assertions, p, rule, "custom");
    if ("error" in v) return setError(v.error);
    setError(null);
    setRuns((r) => [runVariant(v, "Your inputs", cands), ...r].slice(0, 12));
  };
  const runBattery = () => {
    setError(null);
    const out: VariantRun[] = [];
    for (const b of defaultBattery(space, rule)) {
      const v = buildVariant(space, initial, actions, decision.assertions, b.params, rule, b.name);
      out.push("error" in v ? { name: b.name, label: b.name, error: v.error, results: [] } : runVariant(v, b.name, cands));
    }
    setRuns(out);
  };

  const runFresh = (acts: PitAction[]) => {
    const adapter = createPitlaneAdapter(space);
    const expected = rule ? rule.expected(initial, acts) : null;
    const rows = cands.map((c) => {
      const r = runTrace(adapter, { initial, actions: acts }, c.program).outcome;
      if (r.status !== "ok") return { id: c.id, label: c.label, summary: `${r.status}: ${r.reason}`, pass: false };
      const summary = r.observed.objects.map((o) => `${o.id}: ${slotName(space, o.position)}, ${paintName(space, o.paint)}`).join("; ");
      const pass = expected
        ? expected.every((e) =>
            r.observed.objects.some((o) => o.id === e.id && o.paint === e.paint && o.position.x === e.position.x && o.position.y === e.position.y),
          )
        : null;
      return { id: c.id, label: c.label, summary, pass };
    });
    setFresh({
      actions: acts,
      rows,
      note: rule
        ? `Expected values come from your confirmed rule: “${rule.text}”`
        : "No general rule was confirmed, so there is no expected value. Showing outcomes only.",
    });
  };

  const colLabel = (id: string) => (id === "impostor" ? "Hardcoded impostor (negative control)" : (cands.find((c) => c.id === id)?.label ?? id));

  return (
    <Section
      title="Try to break my choice"
      id="break-section"
      aside={<span className="small muted">Fresh inputs are never shown to synthesis. The implementation and the test stay unchanged.</span>}
    >
      <div className="break-grid">
        {space.actors.map((a) => (
          <label key={a} className="field">
            Rename {a}
            <input type="text" value={names[a] ?? a} maxLength={24} onChange={(e) => setNames({ ...names, [a]: e.target.value })} />
          </label>
        ))}
        <label className="field">
          Object ID
          <input type="text" value={objectId} maxLength={32} onChange={(e) => setObjectId(e.target.value)} />
        </label>
        {space.paints.map((p) => (
          <label key={p.id} className="field">
            Replace {p.name} with
            <select value={paints[p.id] ?? p.id} onChange={(e) => setPaints({ ...paints, [p.id]: e.target.value })}>
              {PALETTE.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label className="field">
          Vertical shift
          <input type="number" value={shiftY} min={-120} max={120} step={10} onChange={(e) => setShiftY(Number(e.target.value) || 0)} />
        </label>
        <label className="field inline">
          <input type="checkbox" checked={mirror} onChange={(e) => setMirror(e.target.checked)} /> Swap left and right
        </label>
        <label className="field inline">
          <input type="checkbox" checked={othersFirst} disabled={!rule} onChange={(e) => setOthersFirst(e.target.checked)} /> Other person edits first
        </label>
        <label className="field inline">
          <input type="checkbox" checked={unrelated} disabled={!rule} onChange={(e) => setUnrelated(e.target.checked)} /> Add an unrelated edit
        </label>
        {!rule && (
          <p className="small muted" style={{ gridColumn: "1 / -1", margin: 0 }}>
            Reordering and extra edits change the question itself, so they need a confirmed general rule. Renaming, colors and positions only need your example.
          </p>
        )}
        <div className="row wrap" style={{ gridColumn: "1 / -1" }}>
          <button type="button" className="btn primary" onClick={runOne}>
            Run these inputs
          </button>
          <button type="button" className="btn" onClick={runBattery}>
            Run the standard battery
          </button>
        </div>
        {error && (
          <p className="bad-line" role="alert" style={{ gridColumn: "1 / -1", margin: 0 }}>
            {error}
          </p>
        )}
      </div>

      {runs.length > 0 && (
        <div className="table-wrap">
          <table className="results-table" aria-label="Fresh input results">
            <thead>
              <tr>
                <th scope="col">Inputs</th>
                {cands.map((c) => (
                  <th key={c.id} scope="col">
                    {colLabel(c.id)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {runs.map((r, i) => (
                <tr key={i}>
                  <th scope="row">
                    <div>{r.name}</div>
                    <div className="small muted">{r.label}</div>
                    {r.case && <div className="small mono muted">{r.case.actions.length} events</div>}
                  </th>
                  {r.error ? (
                    <td colSpan={cands.length} className="muted">
                      {r.error}
                    </td>
                  ) : (
                    r.results.map((x) => (
                      <td key={x.candidateId} className={x.pass ? "pass" : "fail"}>
                        {x.pass ? "pass" : x.status === "assertion" ? "fail" : x.status}
                        {!x.pass &&
                          x.failures.slice(0, 2).map((f) => (
                            <div key={f.path} className="small mono">
                              {f.path.split(".").pop()}: expected {fmt(r.space ?? space, f.path, f.expected)}, got {fmt(r.space ?? space, f.path, f.observed)}
                            </div>
                          ))}
                        {x.reason && <div className="small">{x.reason}</div>}
                      </td>
                    ))
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3 style={{ marginTop: 16 }}>Add a fresh trace</h3>
      <ActionComposer space={space} initial={initial} onRun={runFresh} submitLabel="Run on every version" />
      {fresh && (
        <div className="table-wrap">
          <p className="small muted">{fresh.note}</p>
          <table className="results-table">
            <tbody>
              {fresh.rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{colLabel(r.id)}</th>
                  <td className="mono small">{r.summary}</td>
                  <td className={r.pass === null ? "" : r.pass ? "pass" : "fail"}>{r.pass === null ? "—" : r.pass ? "pass" : "fail"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="btn small" onClick={() => props.onNewQuestion(initial, fresh.actions)}>
            Ask this as a new question
          </button>
        </div>
      )}
    </Section>
  );
}
