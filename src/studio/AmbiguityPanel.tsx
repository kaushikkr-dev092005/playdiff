import { useEffect, useState } from "react";
import { canonicalJson } from "../engine/canonical.ts";
import { verifyWitness } from "../engine/explore.ts";
import type { Decision } from "../export/decision.ts";
import { findAmbiguity, type Ambiguity } from "../policies/ambiguity.ts";
import type { StudioCandidate } from "./apps/types.ts";
import { decisionCase, toEngine, type AnyApp } from "./flow.ts";
import { Section } from "./parts.tsx";

export type OpenQuestion = Extract<Ambiguity<unknown>, { kind: "found" }> & { initial: unknown };

type State = { key: string; result: Ambiguity<unknown> } | null;

/**
 * Shown under a passing implementation: says whether the tests so far pin down
 * its behavior, and if not, offers the case that would.
 */
export function AmbiguityPanel(props: {
  app: AnyApp;
  space: unknown;
  /** The decision just locked, followed by the other decisions still in force. */
  decisions: readonly Decision[];
  implementation: StudioCandidate;
  onDecide: (question: OpenQuestion) => void;
}) {
  const { app, space, decisions, implementation } = props;
  const key = canonicalJson({ d: decisions.map((d) => d.id), e: implementation.expr, s: space });
  const [state, setState] = useState<State>(null);

  useEffect(() => {
    const signal = { aborted: false };
    const pause = () => new Promise<void>((r) => setTimeout(r, 0));
    void (async () => {
      await pause();
      if (signal.aborted) return;
      let result: Ambiguity<unknown>;
      try {
        result = await findAmbiguity({
          adapter: app.makeAdapter(space),
          observable: app.observable,
          language: app.language,
          cases: [...decisions.map(decisionCase), ...app.baseline(space)],
          chosen: implementation.expr,
          initial: decisions[0]!.initial,
          search: app.searchConfig,
          signal,
          pause,
        });
      } catch {
        result = { kind: "none", compared: 0, complete: false, maxSize: 0 };
      }
      if (!signal.aborted) setState({ key, result });
    })();
    return () => {
      signal.aborted = true;
    };
    // `key` captures everything the search depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, app]);

  const result = state?.key === key ? state.result : null;

  if (!result)
    return (
      <p className="muted small" role="status" data-testid="ambiguity-checking">
        Checking whether another rule also passes these tests…
      </p>
    );

  if (result.kind === "none")
    return (
      <p className="muted small" data-testid="ambiguity-none">
        {result.complete
          ? `No other rule up to size ${result.maxSize} passes these tests and behaves differently within the search bounds.`
          : "No other passing rule with different behavior was found before the search hit its limits. There may still be one."}
      </p>
    );

  const initial = decisions[0]!.initial;
  const adapter = app.makeAdapter(space);
  const pair: StudioCandidate[] = [implementation, { id: "__rival", label: "", assumption: "", expr: result.rival, source: "local-search" }];
  const { groups } = verifyWitness(adapter, toEngine(pair), initial, result.actions);
  const mine = groups.find((g) => g.candidateIds.includes(implementation.id))?.observed;
  const theirs = groups.find((g) => g.candidateIds.includes("__rival"))?.observed;
  const paths =
    mine != null && theirs != null
      ? app.observable.paths(mine).filter((p) => canonicalJson(app.observable.read(mine, p) ?? null) !== canonicalJson(app.observable.read(theirs, p) ?? null))
      : [];

  return (
    <Section title="Your tests don’t settle this yet" id="ambiguity">
      <p className="small">
        {implementation.label} passes. So does another rule, and the two do different things after these {result.actions.length} events:
      </p>
      <ol className="mono small">
        {result.actions.map((a, i) => (
          <li key={i}>{adapter.describe(a)}</li>
        ))}
      </ol>
      {paths.length > 0 && (
        <table className="fail-table">
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">{implementation.label}</th>
              <th scope="col">The other rule</th>
            </tr>
          </thead>
          <tbody>
            {paths.map((p) => (
              <tr key={p}>
                <th scope="row">{app.pathLabel(space, p)}</th>
                <td className="mono">{app.formatValue(space, p, app.observable.read(mine, p))}</td>
                <td className="mono">{app.formatValue(space, p, app.observable.read(theirs, p))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="row wrap">
        <button type="button" className="btn primary" onClick={() => props.onDecide({ ...result, initial })}>
          Decide this case
        </button>
      </div>
      <p className="muted small">You can also export now. Until this case is decided, either behavior would pass your tests.</p>
    </Section>
  );
}
