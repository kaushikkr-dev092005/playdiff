import { useState } from "react";
import { checkCase } from "../export/assertions.ts";
import type { Decision } from "../export/decision.ts";
import type { StudioCandidate } from "./apps/types.ts";
import type { AnyApp } from "./flow.ts";
import { Section } from "./parts.tsx";

type Row = { name: string; label: string; error?: string; results: { id: string; pass: boolean; status: string; detail: string }[] };

/** Reruns the unchanged implementation on held-out inputs the app provides. */
export function GenericBreakPanel({
  app,
  space,
  decision,
  implementation,
  others,
}: {
  app: AnyApp;
  space: unknown;
  decision: Decision;
  implementation: StudioCandidate;
  others: StudioCandidate[];
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const impostor = app.impostor?.(decision) ?? null;
  const cols = [
    ...[implementation, ...others].map((c) => ({ id: c.id, label: c.label, program: { kind: "policy" as const, expr: c.expr } })),
    ...(impostor ? [impostor] : []),
  ];
  const run = () => {
    const variants = app.freshVariants!(space, decision);
    setRows(
      variants.map((v) => {
        if ("error" in v) return { name: v.name, label: "", error: v.error, results: [] };
        const adapter = app.makeAdapter(v.space);
        return {
          name: v.name,
          label: v.case.label,
          results: cols.map((c) => {
            const r = checkCase(adapter, app.observable, v.case, c.program as never);
            const detail = r.failures
              .slice(0, 2)
              .map(
                (f) =>
                  `${app.pathLabel(v.space, f.path)}: expected ${app.formatValue(v.space, f.path, f.expected)}, got ${app.formatValue(v.space, f.path, f.observed)}`,
              )
              .join("; ");
            return { id: c.id, pass: r.pass, status: r.status, detail: detail || r.reason || "" };
          }),
        };
      }),
    );
  };
  return (
    <Section
      title="Try to break my choice"
      id="break-section"
      aside={<span className="small muted">Held-out inputs, never shown to synthesis. The implementation and the test stay unchanged.</span>}
    >
      <p className="small">
        {decision.rule
          ? `Expected values come from your confirmed rule: “${decision.rule.text}”`
          : "No general rule confirmed: only variants that keep the meaning of your example can be scored."}
      </p>
      <button type="button" className="btn primary" onClick={run}>
        Run held-out inputs
      </button>
      {rows && (
        <div className="table-wrap">
          <table className="results-table" aria-label="Fresh input results">
            <thead>
              <tr>
                <th scope="col">Inputs</th>
                {cols.map((c) => (
                  <th key={c.id} scope="col">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <th scope="row">
                    {r.name}
                    {r.label && r.label !== r.name && <div className="small muted">{r.label}</div>}
                  </th>
                  {r.error ? (
                    <td colSpan={cols.length} className="muted">
                      {r.error}
                    </td>
                  ) : (
                    r.results.map((x) => (
                      <td key={x.id} className={x.pass ? "pass" : "fail"}>
                        {x.pass ? "pass" : x.status === "assertion" ? "fail" : x.status}
                        {!x.pass && x.detail && <div className="small mono">{x.detail}</div>}
                      </td>
                    ))
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
