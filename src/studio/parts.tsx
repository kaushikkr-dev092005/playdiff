import { useEffect, useRef, type ReactNode } from "react";
import { canonicalJson } from "../engine/canonical.ts";
import type { CaseResult } from "../export/assertions.ts";
import type { AnyApp } from "./flow.ts";

export function usePrefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function Timeline(props: {
  app: AnyApp;
  space: unknown;
  actions: unknown[];
  frame: number;
  playing: boolean;
  onFrame: (f: number) => void;
  onPlay: (p: boolean) => void;
  describe: (a: unknown) => string;
  actorOf: (a: unknown) => string;
  isProbe: (a: unknown) => boolean;
  actorColor: (actor: string) => string;
}) {
  const { actions, frame, playing, onFrame, onPlay, describe, actorOf, isProbe } = props;
  const actors = [...new Set(actions.map(actorOf))];
  const n = actions.length;
  return (
    <div className="timeline" aria-label="Shared timeline">
      <div className="tl-controls">
        <button type="button" className="icon-btn" onClick={() => onFrame(0)} aria-label="Back to start" disabled={frame === 0}>
          ⏮
        </button>
        <button type="button" className="icon-btn" onClick={() => onFrame(Math.max(0, frame - 1))} aria-label="Step back" disabled={frame === 0}>
          ◀
        </button>
        <button
          type="button"
          className="icon-btn primary-icon"
          onClick={() => (frame >= n ? (onFrame(0), onPlay(true)) : onPlay(!playing))}
          aria-label={playing ? "Pause" : frame >= n ? "Replay" : "Play"}
        >
          {playing ? "❚❚" : "▶"}
        </button>
        <button type="button" className="icon-btn" onClick={() => onFrame(Math.min(n, frame + 1))} aria-label="Step forward" disabled={frame >= n}>
          ▶|
        </button>
        <input
          type="range"
          min={0}
          max={n}
          value={frame}
          onChange={(e) => onFrame(Number(e.target.value))}
          aria-label="Scrub timeline"
          aria-valuetext={frame === 0 ? "start" : describe(actions[frame - 1])}
        />
        <span className="mono small tl-index">
          event {frame}/{n}
        </span>
      </div>
      <div className="tl-lanes" style={{ gridTemplateColumns: `84px repeat(${n}, 1fr)`, ["--n" as string]: n }}>
        {actors.map((actor) => (
          <div key={actor} className="tl-lane" style={{ display: "contents" }}>
            <div className="tl-actor" style={{ color: props.actorColor(actor) }}>
              {actor}
            </div>
            {actions.map((a, i) =>
              actorOf(a) === actor ? (
                <button
                  key={i}
                  type="button"
                  className={"tl-event" + (i < frame ? " done" : "") + (i === frame - 1 ? " current" : "") + (isProbe(a) ? " probe" : "")}
                  style={{ borderColor: props.actorColor(actor) }}
                  onClick={() => onFrame(i + 1)}
                  aria-label={`Event ${i + 1}: ${describe(a)}`}
                >
                  <span className="mono">{i + 1}</span> {describe(a).replace(new RegExp("^" + escapeRe(actor) + "\\s"), "")}
                </button>
              ) : (
                <div key={i} className="tl-gap" aria-hidden="true" />
              ),
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export type FieldRow = { path: string; label: string; value: string; before: string; changed: boolean; differs: boolean; erasedAuthor: string | null };

export function fieldRows(
  app: AnyApp,
  space: unknown,
  observed: unknown,
  pre: unknown,
  others: unknown[],
  preState: unknown,
  probeActor: string | null,
): FieldRow[] {
  const paths = app.observable.paths(observed);
  return paths.map((path) => {
    const v = app.observable.read(observed, path);
    const b = app.observable.read(pre, path);
    const changed = canonicalJson(v ?? null) !== canonicalJson(b ?? null);
    const differs = others.some((o) => canonicalJson(app.observable.read(o, path) ?? null) !== canonicalJson(v ?? null));
    const author = changed && app.authorOf ? app.authorOf(preState, path) : null;
    return {
      path,
      label: app.pathLabel(space, path),
      value: app.formatValue(space, path, v),
      before: app.formatValue(space, path, b),
      changed,
      differs,
      erasedAuthor: author && author !== probeActor ? author : null,
    };
  });
}

export function OutcomeList({ rows, final }: { rows: FieldRow[]; final: boolean }) {
  return (
    <ul className="outcome">
      {rows.map((r) => (
        <li key={r.path} className={(r.differs && final ? "differs " : "") + (r.changed ? "changed" : "")}>
          <span className="o-label">{r.label}</span>
          <span className="o-value mono">{r.value}</span>
          <span className="o-note">
            {final && r.differs && <strong className="tag amber">differs</strong>}
            {r.before === "—" ? null : r.changed ? <span>was {r.before}</span> : <span className="muted">unchanged</span>}
            {r.erasedAuthor && <span className="tag ink">erases {r.erasedAuthor}’s edit</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function FailureTable({ app, space, result }: { app: AnyApp; space: unknown; result: CaseResult }) {
  if (result.pass) return <p className="ok-line">All selected fields match.</p>;
  if (result.status !== "assertion")
    return (
      <p className="bad-line">
        Execution failure ({result.status}): {result.reason}
      </p>
    );
  return (
    <table className="fail-table">
      <thead>
        <tr>
          <th scope="col">Field</th>
          <th scope="col">Expected</th>
          <th scope="col">Observed</th>
        </tr>
      </thead>
      <tbody>
        {result.failures.map((f) => (
          <tr key={f.path}>
            <th scope="row">{app.pathLabel(space, f.path)}</th>
            <td className="mono">{app.formatValue(space, f.path, f.expected)}</td>
            <td className="mono bad">{app.formatValue(space, f.path, f.observed)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Section({ title, children, id, aside }: { title: string; children: ReactNode; id?: string; aside?: ReactNode }) {
  return (
    <section className="section" aria-labelledby={id ? id + "-h" : undefined} id={id}>
      <header className="section-h">
        <h2 id={id ? id + "-h" : undefined}>{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}

/** Live region for status announcements. */
export function Announcer({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.textContent = text;
  }, [text]);
  return <div ref={ref} className="sr-only" role="status" aria-live="polite" />;
}

export function CodeBlock({ code, label }: { code: string; label: string }) {
  return (
    <pre className="code" aria-label={label} tabIndex={0}>
      <code>{code}</code>
    </pre>
  );
}

export function Badge({ kind, children }: { kind: "ok" | "bad" | "warn" | "info" | "muted"; children: ReactNode }) {
  return <span className={`badge ${kind}`}>{children}</span>;
}
