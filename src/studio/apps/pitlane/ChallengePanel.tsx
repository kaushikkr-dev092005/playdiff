import { useState } from "react";
import type { ChallengePanelProps } from "../types.ts";
import { initialState, PALETTE, type PitAction, type PitSpace, type PitState } from "../../../adapters/pitlane/model.ts";
import { Section } from "../../parts.tsx";
import { ActionComposer } from "./ActionComposer.tsx";

/** Blind challenge: edit the starting state and bounds, or compose a trace the explorer never saw. */
export function PitlaneChallengePanel(props: ChallengePanelProps<PitState, PitAction, PitSpace>) {
  const { space, config } = props;
  const o = space.objects[0]!;
  const [actors, setActors] = useState(space.actors.join(", "));
  const [id, setId] = useState(o.id);
  const [label, setLabel] = useState(o.label);
  const [leftX, setLeftX] = useState(space.positionSlots[0]!.at.x);
  const [rightX, setRightX] = useState(space.positionSlots[1]!.at.x);
  const [y, setY] = useState(o.position.y);
  const [startAt, setStartAt] = useState<"left" | "right">(o.position.x === space.positionSlots[1]!.at.x ? "right" : "left");
  const [paintA, setPaintA] = useState(space.paints[0]!.id);
  const [paintB, setPaintB] = useState(space.paints[1]!.id);
  const [maxEdits, setMaxEdits] = useState(config.maxEdits);
  const [seed, setSeed] = useState(config.seed);
  const [err, setErr] = useState<string | null>(null);

  const build = (): PitSpace | null => {
    const names = actors
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length < 1 || names.length > 3) return (setErr("Use one to three people."), null);
    if (names.some((n) => !/^[\p{L}\p{N} _.'-]{1,24}$/u.test(n)) || new Set(names).size !== names.length)
      return (setErr("Names must be distinct, 1–24 letters or numbers."), null);
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) return (setErr("Object ID: letters, numbers, _ and -."), null);
    if (!/^[A-Za-z0-9]{1,3}$/.test(label)) return (setErr("Number: 1–3 letters or digits."), null);
    if (paintA === paintB) return (setErr("Pick two different colors."), null);
    for (const v of [leftX, rightX]) if (v < 100 || v > 620) return (setErr("Positions must be between 100 and 620."), null);
    if (Math.abs(leftX - rightX) < 200) return (setErr("Keep left and right at least 200 apart."), null);
    if (y < 80 || y > 320) return (setErr("Vertical position must be between 80 and 320."), null);
    setErr(null);
    const slots = [
      { name: "left", at: { x: leftX, y } },
      { name: "right", at: { x: rightX, y } },
    ];
    const start = slots[startAt === "left" ? 0 : 1]!.at;
    return {
      ...space,
      actors: names,
      probeActors: [names[0]!],
      objects: [{ id, label, position: { ...start }, paint: paintA }],
      positionSlots: slots,
      paints: [PALETTE.find((p) => p.id === paintA)!, PALETTE.find((p) => p.id === paintB)!],
    };
  };

  return (
    <Section title="Blind challenge" id="challenge" aside={<span className="small muted">Change anything, then search again or compose your own trace.</span>}>
      <div className="break-grid">
        <label className="field">
          People (first one presses {"Undo"})
          <input type="text" value={actors} onChange={(e) => setActors(e.target.value)} />
        </label>
        <label className="field">
          Object ID
          <input type="text" value={id} onChange={(e) => setId(e.target.value)} />
        </label>
        <label className="field">
          Racing number
          <input type="text" value={label} maxLength={3} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label className="field">
          Starts at
          <select value={startAt} onChange={(e) => setStartAt(e.target.value as "left" | "right")}>
            <option value="left">left</option>
            <option value="right">right</option>
          </select>
        </label>
        <label className="field">
          Left x
          <input type="number" value={leftX} onChange={(e) => setLeftX(Number(e.target.value) | 0)} />
        </label>
        <label className="field">
          Right x
          <input type="number" value={rightX} onChange={(e) => setRightX(Number(e.target.value) | 0)} />
        </label>
        <label className="field">
          y
          <input type="number" value={y} onChange={(e) => setY(Number(e.target.value) | 0)} />
        </label>
        <label className="field">
          Starting color
          <select value={paintA} onChange={(e) => setPaintA(e.target.value)}>
            {PALETTE.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Other color
          <select value={paintB} onChange={(e) => setPaintB(e.target.value)}>
            {PALETTE.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Max edits before Undo
          <input type="number" min={1} max={5} value={maxEdits} onChange={(e) => setMaxEdits(Math.max(1, Math.min(5, Number(e.target.value) | 0)))} />
        </label>
        <label className="field">
          Seed (recorded in exports)
          <input type="number" min={1} max={99999} value={seed} onChange={(e) => setSeed(Math.max(1, Number(e.target.value) | 0))} />
        </label>
        <div className="row wrap" style={{ gridColumn: "1 / -1" }}>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              const sp = build();
              if (sp) props.onApply(sp, initialState(sp), { maxEdits, seed });
            }}
          >
            Find the disagreement from this start
          </button>
        </div>
        {err && (
          <p className="bad-line" role="alert" style={{ gridColumn: "1 / -1", margin: 0 }}>
            {err}
          </p>
        )}
      </div>
      <h3 style={{ marginTop: 14 }}>Or paste / compose a trace</h3>
      <p className="small muted">
        Uses the current starting state. If the versions disagree, the trace is reduced and replayed; otherwise PlayDiff says they agree.
      </p>
      <ActionComposer space={space} initial={props.initial} onRun={props.onTrace} submitLabel="Compare on this trace" />
    </Section>
  );
}
