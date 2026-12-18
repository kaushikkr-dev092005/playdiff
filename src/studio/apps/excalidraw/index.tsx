import { useState } from "react";
import type { StudioApp } from "../types.ts";
import { createExcalidrawAdapter, EXCALIDRAW_ADAPTER_VERSION } from "../../../adapters/excalidraw/adapter.ts";
import { SIMILAR_LANGUAGE } from "../../../adapters/excalidraw/language.ts";
import {
  colorName,
  DEFAULT_X_SPACE,
  FILLS,
  sceneFrom,
  STROKES,
  type XAction,
  type XObservation,
  type XShape,
  type XSpace,
  type XState,
} from "../../../adapters/excalidraw/model.ts";
import { constantIdImpostor, X_AUTHORED } from "../../../adapters/excalidraw/policies.ts";
import {
  expectedSelection,
  FIVE_SHAPES,
  freshIds,
  heldOutScenes,
  probe,
  ruleCase,
  rulesConsistentWith,
  xBaseline,
  xObservable,
  X_RULES,
} from "../../../adapters/excalidraw/scenes.ts";
import { candidateFiles, emitNativeTest, similarPolicyHash, X_PATHS } from "../../../adapters/excalidraw/emit.ts";
import { validateExcalidrawInner } from "../../../adapters/excalidraw/schema.ts";
import { localRepair } from "../../../policies/repair.ts";
import { unifiedPatch } from "../../../export/patch.ts";
import { sha256Hex } from "../../../engine/hash.ts";
import { decisionCase } from "../../flow.ts";
import { Badge, Section } from "../../parts.tsx";

const rawBase = import.meta.glob("/integrations/excalidraw/base/packages/**/*", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const B = (p: string) => rawBase[`/integrations/excalidraw/base/${p}`] ?? "";
const upstreamBase = { types: B(X_PATHS.types), index: B(X_PATHS.index), en: B(X_PATHS.en) };
const baseFiles: Record<string, string> = { [X_PATHS.types]: upstreamBase.types, [X_PATHS.index]: upstreamBase.index, [X_PATHS.en]: upstreamBase.en };
const evidenceRaw = import.meta.glob("/artifacts/excalidraw/evidence.json", { import: "default", eager: true }) as Record<string, unknown>;
const evidence = (evidenceRaw["/artifacts/excalidraw/evidence.json"] ?? null) as null | {
  upstream: { commit: string; url: string };
  statuses: Record<string, boolean>;
  startedAt: string;
  observedAB?: Record<string, { scene: string; native: string[] | null; agree: boolean }[]>;
  verification?: { sequence: { step: string; status: string; passed: number; failed: number }[]; ok: boolean; checks: Record<string, any> };
  repair?: { rendered: string };
  fullSuite?: Record<string, any>;
};

const LABELS = new Map<string, string>();
const W = 760;
const Hh = 260;

function preProbe(initial: XState, actions: readonly XAction[]): XState {
  const a = createExcalidrawAdapter(DEFAULT_X_SPACE);
  return actions.filter((x) => x.type !== "selectSimilar").reduce((s, x) => a.step(s, x, { kind: "policy", expr: X_AUTHORED[0]!.expr }), initial);
}

function layout(state: XState) {
  const n = state.elements.length;
  const cols = Math.min(n, 6);
  const cw = Math.min(124, (W - 40) / Math.max(cols, 1));
  return state.elements.map((e, i) => ({ e, x: 20 + (i % cols) * cw + cw * 0.08, y: 50 + Math.floor(i / cols) * 100, w: cw * 0.84, h: 64 }));
}

function Scene({ state, differing = [], label, onToggle }: { state: XState; differing?: string[]; label: string; onToggle?: (id: string) => void }) {
  const items = layout(state);
  const rows = Math.ceil(state.elements.length / 6);
  const height = Math.max(Hh, 70 + rows * 100);
  const sel = new Set(state.selected);
  return (
    <svg
      className="pit-canvas xcanvas"
      viewBox={`0 0 ${W} ${height}`}
      style={{ aspectRatio: `${W} / ${height}` }}
      role={onToggle ? "group" : "img"}
      aria-label={`${label}: selected ${
        items
          .filter((i) => sel.has(i.e.id))
          .map((i) => i.e.label)
          .join(", ") || "nothing"
      }`}
    >
      <rect width={W} height={height} fill="var(--canvas)" />
      <text x={16} y={26} fontSize={11} fontFamily="var(--mono)" fill="var(--muted)">
        simulated scene · selection highlighted
      </text>
      {items.map(({ e, x, y, w, h }) => {
        const on = sel.has(e.id);
        const dim = e.locked || e.isDeleted;
        const body = (
          <g key={e.id} opacity={e.isDeleted ? 0.25 : 1}>
            {e.type === "ellipse" ? (
              <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} fill={e.backgroundColor} stroke={e.strokeColor} strokeWidth={2.5} />
            ) : (
              <rect x={x} y={y} width={w} height={h} rx={6} fill={e.backgroundColor} stroke={e.strokeColor} strokeWidth={2.5} />
            )}
            <text x={x + w / 2} y={y + h / 2 + 5} textAnchor="middle" fontFamily="var(--mono)" fontSize={15} fontWeight={700} fill="#1e1e1e">
              {e.label}
            </text>
            {on && <rect x={x - 6} y={y - 6} width={w + 12} height={h + 12} rx={8} fill="none" stroke="var(--cobalt)" strokeWidth={2} strokeDasharray="5 3" />}
            <text x={x + w / 2} y={y + h + 18} textAnchor="middle" fontSize={10} fontFamily="var(--mono)" fill="var(--muted)">
              {colorName(e.backgroundColor)}/{colorName(e.strokeColor)}
              {e.locked ? " · locked" : ""}
              {e.isDeleted ? " · deleted" : ""}
              {e.groupIds.length ? " · grouped" : ""}
            </text>
          </g>
        );
        if (!onToggle || dim) return body;
        return (
          <g
            key={e.id}
            role="checkbox"
            aria-checked={on}
            aria-label={`${e.label}, ${colorName(e.backgroundColor)} fill, ${colorName(e.strokeColor)} outline`}
            tabIndex={0}
            style={{ cursor: "pointer" }}
            onClick={() => onToggle(e.id)}
            onKeyDown={(ev) => {
              if (ev.key === " " || ev.key === "Enter") {
                ev.preventDefault();
                onToggle(e.id);
              }
            }}
          >
            {body}
          </g>
        );
      })}
      {differing.length > 0 && (
        <text x={W - 16} y={26} textAnchor="end" fontSize={12} fontFamily="var(--mono)" fill="var(--amber-ink)" fontWeight={600}>
          selection differs
        </text>
      )}
    </svg>
  );
}

function SelectionEditor({ start, value, onChange }: { start: XState; value: XObservation; onChange: (o: XObservation) => void }) {
  const toggle = (id: string) => {
    const s = new Set(value.selected);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    onChange({ selected: [...s].sort() });
  };
  return (
    <div>
      <Scene state={{ ...start, selected: value.selected }} label="Your expected selection" onToggle={toggle} />
      <p className="small muted" style={{ padding: "0 12px" }}>
        Click or press Space on shapes to choose exactly what Select similar should select.
      </p>
    </div>
  );
}

const fillOpts = FILLS;
const strokeOpts = STROKES;

function SceneChallenge(props: {
  onApply: (sp: XSpace, s: XState, cfg: { maxEdits: number; seed: number }) => void;
  config: { maxEdits: number; seed: number };
  initial: XState;
}) {
  const [rows, setRows] = useState(() =>
    (props.initial.elements.length > 1 ? props.initial : FIVE_SHAPES).elements.map((e) => ({
      label: e.label,
      fill: e.backgroundColor,
      stroke: e.strokeColor,
      locked: e.locked,
      isDeleted: e.isDeleted,
    })),
  );
  const [ref, setRef] = useState("R");
  const [err, setErr] = useState<string | null>(null);
  const set = (i: number, p: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const build = () => {
    const labels = rows.map((r) => r.label);
    if (new Set(labels).size !== labels.length || labels.some((l) => !/^[A-Z][A-Z0-9]{0,2}$/.test(l)))
      return (setErr("Labels must be unique: a capital letter plus up to two letters or digits."), null);
    if (!labels.includes(ref)) return (setErr("Pick a reference shape that exists."), null);
    setErr(null);
    return freshIds(
      sceneFrom(
        rows.map((r) => ({ label: r.label, fill: r.fill, stroke: r.stroke, extra: { locked: r.locked, isDeleted: r.isDeleted } })),
        ref,
      ),
      props.config.seed * 7919,
    );
  };
  return (
    <Section title="Edit the scene" id="challenge" aside={<span className="small muted">IDs are regenerated from the seed for every run.</span>}>
      <ol className="composer">
        {rows.map((r, i) => (
          <li key={i}>
            <input
              aria-label={`Shape ${i + 1} label`}
              value={r.label}
              maxLength={3}
              style={{ width: 48 }}
              onChange={(e) => set(i, { label: e.target.value.toUpperCase() })}
            />
            <select aria-label={`Shape ${i + 1} fill`} value={r.fill} onChange={(e) => set(i, { fill: e.target.value })}>
              {fillOpts.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} fill
                </option>
              ))}
            </select>
            <select aria-label={`Shape ${i + 1} outline`} value={r.stroke} onChange={(e) => set(i, { stroke: e.target.value })}>
              {strokeOpts.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} outline
                </option>
              ))}
            </select>
            <label className="small">
              <input type="checkbox" checked={r.locked} onChange={(e) => set(i, { locked: e.target.checked })} /> locked
            </label>
            <label className="small">
              <input type="checkbox" checked={r.isDeleted} onChange={(e) => set(i, { isDeleted: e.target.checked })} /> deleted
            </label>
            <label className="small">
              <input type="radio" name="ref" checked={ref === r.label} onChange={() => setRef(r.label)} /> reference
            </label>
            <button type="button" className="btn small" onClick={() => setRows(rows.filter((_, j) => j !== i))} disabled={rows.length <= 1}>
              Remove
            </button>
          </li>
        ))}
      </ol>
      <div className="row wrap">
        <button
          type="button"
          className="btn small"
          disabled={rows.length >= 10}
          onClick={() => setRows([...rows, { label: "N" + rows.length, fill: fillOpts[0]!.id, stroke: strokeOpts[0]!.id, locked: false, isDeleted: false }])}
        >
          Add shape
        </button>
        <button type="button" className="btn small" onClick={() => setRows([...rows].reverse())}>
          Shuffle order
        </button>
        <button
          type="button"
          className="btn small"
          onClick={() =>
            setRows(FIVE_SHAPES.elements.map((e) => ({ label: e.label, fill: e.backgroundColor, stroke: e.strokeColor, locked: false, isDeleted: false })))
          }
        >
          Load the five-shape example
        </button>
        <button
          type="button"
          className="btn primary small"
          onClick={() => {
            const s = build();
            if (s) props.onApply(DEFAULT_X_SPACE, s, { maxEdits: 0, seed: props.config.seed });
          }}
        >
          Compare on this scene
        </button>
      </div>
      {err && (
        <p className="bad-line small" role="alert">
          {err}
        </p>
      )}
    </Section>
  );
}

function EvidencePanel() {
  const st = evidence?.statuses ?? {};
  const label = (k: string, text: string) => (st[k] ? <Badge kind="ok">{text}</Badge> : <Badge kind="muted">{text}: not yet</Badge>);
  return (
    <Section title="Real Excalidraw evidence" id="evidence" aside={<span className="small muted">From the local pipeline run, not from this browser.</span>}>
      {!evidence ? (
        <p className="small">
          No pipeline run recorded in this build. Run <code>npx tsx integrations/excalidraw/pipeline.ts --approve R,T --rule same-fill-and-outline</code>{" "}
          locally; it executes the real editor action in fresh checkouts of the pinned upstream commit.
        </p>
      ) : (
        <>
          <p className="row wrap">
            {label("simulated", "Simulated")}
            {label("observedInExcalidraw", "Observed in Excalidraw")}
            {label("nativeTestsPassed", "Native tests passed")}
            {label("freshCheckoutVerified", "Fresh checkout verified")}
          </p>
          <p className="small mono">
            {evidence.upstream.url} @ {evidence.upstream.commit.slice(0, 12)} · run {evidence.startedAt}
          </p>
          {evidence.observedAB && (
            <p className="small">
              Native selection on the five-shape scene: A → {evidence.observedAB.A?.find((r) => r.scene === "five-shapes")?.native?.join(", ")}; B →{" "}
              {evidence.observedAB.B?.find((r) => r.scene === "five-shapes")?.native?.join(", ")}. Prediction, compiled rule and editor agreed on{" "}
              {evidence.observedAB.A?.filter((r) => r.agree).length}/{evidence.observedAB.A?.length} scenes for A and{" "}
              {evidence.observedAB.B?.filter((r) => r.agree).length}/{evidence.observedAB.B?.length} for B.
            </p>
          )}
          {evidence.verification && (
            <table className="results-table">
              <tbody>
                {evidence.verification.sequence.map((s) => (
                  <tr key={s.step}>
                    <th scope="row">{s.step}</th>
                    <td className={s.status === "pass" ? "pass" : "fail"}>
                      {s.status} ({s.passed} passed, {s.failed} failed)
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="small muted">
            The canvases above are PlayDiff’s model of the scene. The model, the compiled rule and the real editor are compared on every scene; verification
            stops on any mismatch.
          </p>
        </>
      )}
    </Section>
  );
}

export const excalidrawApp: StudioApp<XState, XAction, XObservation, XSpace> = {
  id: "excalidraw",
  name: "Excalidraw",
  summary: "Real upstream app · Select similar",
  defaultRequirement: "Select shapes that look like this one.",
  probeVerb: "Select similar",
  adapterVersion: EXCALIDRAW_ADAPTER_VERSION,
  defaultSpace: DEFAULT_X_SPACE,
  makeAdapter: (space) => {
    const a = createExcalidrawAdapter(space);
    // Presentation only: remember shape labels so selections can be shown as "R, T" instead of raw IDs.
    return { ...a, observe: (s: XState) => (s.elements.forEach((e) => LABELS.set(e.id, e.label)), a.observe(s)) } as never;
  },
  language: SIMILAR_LANGUAGE,
  authored: X_AUTHORED.map((c) => ({ ...c, source: "authored" as const })),
  observable: xObservable,
  searchConfig: { mode: "shortest", maxEdits: 3, maxProbes: 1, probeTerminal: true, nodeCap: 5000, timeBudgetMs: 2000 },
  baseline: () => xBaseline(),
  repair(space, decisions, signal) {
    return localRepair(
      createExcalidrawAdapter(space) as never,
      xObservable,
      SIMILAR_LANGUAGE,
      [...decisions.map((d) => decisionCase(d) as never), ...xBaseline()],
      { maxSize: 7, signal },
    );
  },
  rulesFor(initial, actions, assertions) {
    const pre = preProbe(initial, actions);
    return rulesConsistentWith(pre, assertions[0]?.expected as string[]).map((r) => ({ id: r.id, text: r.text }));
  },
  formatValue: (_s, _p, v) =>
    Array.isArray(v)
      ? v.length
        ? v
            .map((id) => LABELS.get(String(id)) ?? String(id))
            .sort()
            .join(", ")
        : "nothing"
      : "—",
  pathLabel: () => "selection",
  Canvas: (p) => <Scene state={p.state} differing={p.differing ?? []} label={p.label} />,
  Editor: (p) => <SelectionEditor start={p.start} value={p.value} onChange={p.onChange} />,
  baseFiles,
  exportFiles(base, d, expr) {
    const pre = preProbe(d.initial as XState, d.actions as XAction[]);
    const test = {
      path: X_PATHS.test,
      content: emitNativeTest({
        id: d.id,
        requirement: d.requirement,
        initial: pre,
        expectedIds: d.assertions[0]!.expected as string[],
        rule: d.rule?.text ?? null,
      }),
    };
    const files: Record<string, string> = { [test.path]: test.content };
    let policyModule = null;
    if (expr) {
      Object.assign(files, candidateFiles({ types: base[X_PATHS.types]!, index: base[X_PATHS.index]!, en: base[X_PATHS.en]! }, expr));
      policyModule = { path: X_PATHS.rule, content: files[X_PATHS.rule]!, changed: true };
    }
    const patch = unifiedPatch(Object.entries(files).map(([path, after]) => ({ path, before: base[path] ?? null, after })));
    const manifest = {
      schema: "playdiff.manifest/1",
      adapter: d.adapter,
      upstream: { url: "https://github.com/excalidraw/excalidraw", commit: evidence?.upstream.commit ?? "3eeb6026bc7f25884491fbadc1941aaffe0ed104" },
      decision: { id: d.id, revision: d.revision, rule: d.rule },
      hashes: { test: sha256Hex(test.content), patch: sha256Hex(patch), policy: expr ? similarPolicyHash(expr) : null },
      verify: ["npx tsx integrations/excalidraw/pipeline.ts --decision <this decision.json>"],
    };
    return { patch, patchHash: sha256Hex(patch), test: { ...test, hash: sha256Hex(test.content) }, manifest, staleBase: [], policyModule };
  },
  validateInner: validateExcalidrawInner,
  baseRoot: "excalidraw",
  correctionStart: (pre) => pre,
  ChallengePanel: (p) => <SceneChallenge onApply={p.onApply} config={p.config} initial={p.initial} />,
  freshVariants(space, d) {
    const pre = preProbe(d.initial as XState, d.actions as XAction[]);
    const expected = d.assertions[0]!.expected as string[];
    const labels = pre.elements.filter((e) => expected.includes(e.id)).map((e) => e.label);
    const renamed = freshIds(pre, 4242);
    const out: ReturnType<NonNullable<StudioApp<XState, XAction, XObservation, XSpace>["freshVariants"]>> = [
      {
        name: "same scene, new element IDs",
        space,
        case: {
          id: "ids",
          label: "only the IDs change",
          initial: renamed,
          actions: [probe()],
          assertions: [
            {
              path: "selected",
              expected: renamed.elements
                .filter((e) => labels.includes(e.label))
                .map((e) => e.id)
                .sort(),
            },
          ],
        },
      },
    ];
    const rule = X_RULES.find((r) => r.id === d.rule?.id);
    if (!rule) out.push({ name: "other scenes", error: "Confirm a general rule to score other scenes." });
    else for (const h of heldOutScenes()) out.push({ name: h.name, space, case: ruleCase(rule, h.name, h.name, h.state) });
    return out;
  },
  impostor(d) {
    return constantIdImpostor(d.assertions[0]!.expected as string[]) as never;
  },
  EvidencePanel: () => <EvidencePanel />,
  scopeNote: "One selected, ungrouped, unlocked, solid, opaque rectangle as the reference. Other selections leave the selection unchanged.",
};

export { expectedSelection };
