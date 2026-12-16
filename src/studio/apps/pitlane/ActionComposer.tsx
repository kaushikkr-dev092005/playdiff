import { useState } from "react";
import { z } from "zod";
import { PALETTE, type PitAction, type PitSpace, type PitState } from "../../../adapters/pitlane/model.ts";
import { PitActionSchema } from "../../../adapters/pitlane/schema.ts";

type Row = { kind: "move" | "paint" | "undo"; actor: string; objectId: string; slot: string; x: number; y: number; paint: string };

function toAction(r: Row, space: PitSpace): PitAction {
  if (r.kind === "undo") return { type: "undo", actor: r.actor };
  if (r.kind === "paint") return { type: "setPaint", actor: r.actor, objectId: r.objectId, value: r.paint };
  const slot = space.positionSlots.find((s) => s.name === r.slot);
  return { type: "setPosition", actor: r.actor, objectId: r.objectId, value: slot ? { ...slot.at } : { x: r.x, y: r.y } };
}

function fromAction(a: PitAction, space: PitSpace): Row {
  const base = { actor: a.actor, objectId: space.objects[0]!.id, slot: space.positionSlots[0]!.name, x: 0, y: 0, paint: space.paints[0]!.id };
  if (a.type === "undo") return { ...base, kind: "undo" };
  if (a.type === "setPaint") return { ...base, kind: "paint", objectId: a.objectId, paint: a.value };
  const slot = space.positionSlots.find((s) => s.at.x === a.value.x && s.at.y === a.value.y);
  return { ...base, kind: "move", objectId: a.objectId, slot: slot?.name ?? "custom", x: a.value.x, y: a.value.y };
}

/** Bounded action composer with JSON paste. All input is validated; nothing is executed beyond the adapter's step. */
export function ActionComposer({
  space,
  initial,
  onRun,
  submitLabel,
}: {
  space: PitSpace;
  initial: PitState;
  onRun: (a: PitAction[]) => void;
  submitLabel: string;
}) {
  void initial;
  const actors = [...new Set([...space.actors, ...space.probeActors])];
  const obj = space.objects[0]!.id;
  const [rows, setRows] = useState<Row[]>(() => [
    { kind: "paint", actor: actors[1] ?? actors[0]!, objectId: obj, slot: "left", x: 0, y: 0, paint: space.paints[1]?.id ?? space.paints[0]!.id },
    { kind: "move", actor: actors[0]!, objectId: obj, slot: space.positionSlots[1]?.name ?? "left", x: 0, y: 0, paint: space.paints[0]!.id },
    { kind: "undo", actor: space.probeActors[0]!, objectId: obj, slot: "left", x: 0, y: 0, paint: space.paints[0]!.id },
  ]);
  const [paste, setPaste] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const set = (i: number, p: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const paints = [...space.paints, ...PALETTE.filter((p) => !space.paints.some((q) => q.id === p.id))];

  const loadPaste = () => {
    try {
      const parsed = z.array(PitActionSchema).min(1).max(12).safeParse(JSON.parse(paste));
      if (!parsed.success) return setErr("Not a valid trace: " + parsed.error.issues[0]?.message);
      setRows(parsed.data.map((a) => fromAction(a as PitAction, space)));
      setErr(null);
    } catch {
      setErr("Not valid JSON.");
    }
  };

  return (
    <div>
      <ol className="composer" aria-label="Actions">
        {rows.map((r, i) => (
          <li key={i}>
            <span className="mono small">{i + 1}</span>
            <select aria-label={`Action ${i + 1} actor`} value={r.actor} onChange={(e) => set(i, { actor: e.target.value })}>
              {actors.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
            <select aria-label={`Action ${i + 1} type`} value={r.kind} onChange={(e) => set(i, { kind: e.target.value as Row["kind"] })}>
              <option value="move">moves</option>
              <option value="paint">paints</option>
              <option value="undo">presses Undo</option>
            </select>
            {r.kind !== "undo" && space.objects.length > 1 && (
              <select aria-label={`Action ${i + 1} object`} value={r.objectId} onChange={(e) => set(i, { objectId: e.target.value })}>
                {space.objects.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.id}
                  </option>
                ))}
              </select>
            )}
            {r.kind === "move" && (
              <select aria-label={`Action ${i + 1} position`} value={r.slot} onChange={(e) => set(i, { slot: e.target.value })}>
                {space.positionSlots.map((s) => (
                  <option key={s.name}>{s.name}</option>
                ))}
                <option value="custom">custom…</option>
              </select>
            )}
            {r.kind === "move" && r.slot === "custom" && (
              <>
                <input
                  aria-label="x"
                  type="number"
                  value={r.x}
                  min={0}
                  max={space.canvas.width}
                  onChange={(e) => set(i, { x: Number(e.target.value) | 0 })}
                  style={{ width: 64 }}
                />
                <input
                  aria-label="y"
                  type="number"
                  value={r.y}
                  min={0}
                  max={space.canvas.height}
                  onChange={(e) => set(i, { y: Number(e.target.value) | 0 })}
                  style={{ width: 64 }}
                />
              </>
            )}
            {r.kind === "paint" && (
              <select aria-label={`Action ${i + 1} paint`} value={r.paint} onChange={(e) => set(i, { paint: e.target.value })}>
                {paints.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="btn small"
              aria-label={`Remove action ${i + 1}`}
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
              disabled={rows.length <= 1}
            >
              Remove
            </button>
          </li>
        ))}
      </ol>
      <div className="row wrap">
        <button
          type="button"
          className="btn small"
          onClick={() => setRows([...rows, { ...rows[rows.length - 1]!, kind: "paint" }])}
          disabled={rows.length >= 12}
        >
          Add action
        </button>
        <button type="button" className="btn primary small" onClick={() => onRun(rows.map((r) => toAction(r, space)))}>
          {submitLabel}
        </button>
      </div>
      <details style={{ marginTop: 8 }}>
        <summary className="small">Paste a trace as JSON</summary>
        <label className="field">
          <span className="sr-only">Trace JSON</span>
          <textarea
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder='[{"type":"setPaint","actor":"Mira","objectId":"car-07","value":"orange"},{"type":"undo","actor":"You"}]'
          />
        </label>
        <button type="button" className="btn small" onClick={loadPaste}>
          Load
        </button>
        <button type="button" className="btn small ghost" onClick={() => setPaste(JSON.stringify(rows.map((r) => toAction(r, space))))}>
          Copy current as JSON
        </button>
        {err && (
          <p className="bad-line small" role="alert">
            {err}
          </p>
        )}
      </details>
    </div>
  );
}
