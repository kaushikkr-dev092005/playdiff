import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { CarShape, SoftShadowDefs } from "./Car.tsx";
import { PALETTE, paintName, slotName, type PitAction, type PitObservation, type PitSpace, type PitState, type Vec } from "../../../adapters/pitlane/model.ts";

const ACTOR_COLORS = ["var(--cobalt)", "var(--mira)", "#6b4fd8", "#a2541b"];
const UNDO_ANCHOR = { x: 664, y: 30 };

export function actorColor(space: PitSpace, actor: string): string {
  const i = space.actors.indexOf(actor);
  return ACTOR_COLORS[(i < 0 ? 3 : i) % ACTOR_COLORS.length]!;
}

function Cursor({ at, actor, color }: { at: Vec; actor: string; color: string }) {
  return (
    <g className="ghost-cursor" style={{ transform: `translate(${at.x}px, ${at.y}px)` }} aria-hidden="true">
      <path d="M 0 0 L 0 20 L 5.5 15 L 9.5 24 L 13 22.4 L 9 13.6 L 16 13.6 Z" fill={color} stroke="#fff" strokeWidth={1.4} />
      <rect x={14} y={20} rx={4} height={18} width={actor.length * 7.4 + 12} fill={color} />
      <text x={20} y={33} fontSize={11.5} fontFamily="var(--sans)" fontWeight={600} fill="#fff">
        {actor}
      </text>
    </g>
  );
}

function Scene({ space, children, uid }: { space: PitSpace; children: React.ReactNode; uid: string }) {
  return (
    <>
      <SoftShadowDefs />
      <rect width={space.canvas.width} height={space.canvas.height} fill="var(--canvas)" />
      <rect width={space.canvas.width} height={space.canvas.height} fill="url(#pd-grid)" style={{ color: "var(--ink)" }} />
      {space.positionSlots.map((s) => (
        <g key={s.name + uid} aria-hidden="true">
          <rect x={s.at.x - 100} y={s.at.y - 56} width={200} height={112} rx={10} fill="none" stroke="var(--rule-strong)" strokeDasharray="3 5" />
          <text x={s.at.x - 92} y={s.at.y - 42} fontSize={11} fontFamily="var(--mono)" fill="var(--muted)">
            {s.name}
          </text>
        </g>
      ))}
      <g aria-hidden="true">
        <rect x={UNDO_ANCHOR.x - 34} y={UNDO_ANCHOR.y - 14} width={60} height={26} rx={6} fill="var(--paper)" stroke="var(--rule-strong)" />
        <text x={UNDO_ANCHOR.x - 4} y={UNDO_ANCHOR.y + 4} textAnchor="middle" fontSize={12} fontFamily="var(--sans)" fill="var(--ink)">
          ↶ Undo
        </text>
      </g>
      {children}
    </>
  );
}

export function describeState(space: PitSpace, s: { objects: { id: string; position: Vec; paint: string; label?: string }[] }): string {
  return s.objects.map((o) => `car ${o.label ?? o.id} at ${slotName(space, o.position)}, ${paintName(space, o.paint)}`).join("; ");
}

export function PitlaneCanvas(props: {
  space: PitSpace;
  state: PitState;
  prev?: PitState | undefined;
  action?: PitAction | undefined;
  differing?: string[];
  label: string;
}) {
  const { space, state, prev, action, differing = [], label } = props;
  const uid = useId().replace(/:/g, "");
  let cursor: { at: Vec; actor: string } | null = null;
  if (action) {
    if (action.type === "undo") cursor = { at: { x: UNDO_ANCHOR.x - 6, y: UNDO_ANCHOR.y + 4 }, actor: action.actor };
    else {
      const o = state.objects.find((x) => x.id === action.objectId);
      if (o) cursor = { at: { x: o.position.x + (action.type === "setPaint" ? -30 : 26), y: o.position.y + 14 }, actor: action.actor };
    }
  }
  return (
    <svg className="pit-canvas" viewBox={`0 0 ${space.canvas.width} ${space.canvas.height}`} role="img" aria-label={`${label}: ${describeState(space, state)}`}>
      <Scene space={space} uid={uid}>
        {prev?.objects.map((p) => {
          const now = state.objects.find((o) => o.id === p.id);
          if (!now || (now.position.x === p.position.x && now.position.y === p.position.y)) return null;
          return (
            <g key={"ghost" + p.id} transform={`translate(${p.position.x} ${p.position.y})`} style={{ color: "var(--muted)" }}>
              <CarShape paint={p.paint} label={p.label} outline uid={uid + p.id + "g"} />
            </g>
          );
        })}
        {state.objects.map((o) => {
          const posDiff = differing.includes(`${o.id}.position`);
          const paintDiff = differing.includes(`${o.id}.paint`);
          return (
            <g key={o.id} className="car" style={{ transform: `translate(${o.position.x}px, ${o.position.y}px)` }}>
              {(posDiff || paintDiff) && <rect x={-98} y={-52} width={196} height={104} rx={12} className="diff-ring" />}
              <CarShape paint={o.paint} label={o.label} uid={uid + o.id} />
              {(posDiff || paintDiff) && (
                <text y={70} textAnchor="middle" className="diff-tag">
                  {[posDiff && "position differs", paintDiff && "paint differs"].filter(Boolean).join(" · ")}
                </text>
              )}
            </g>
          );
        })}
        {cursor && <Cursor at={cursor.at} actor={cursor.actor} color={actorColor(space, cursor.actor)} />}
      </Scene>
    </svg>
  );
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Editable correction canvas: drag, arrow keys, or tap-to-place; paint swatches below. */
export function PitlaneEditor(props: { space: PitSpace; start: PitState; value: PitObservation; onChange: (o: PitObservation) => void }) {
  const { space, start, value, onChange } = props;
  const uid = useId().replace(/:/g, "");
  const svgRef = useRef<SVGSVGElement>(null);
  const [selected, setSelected] = useState(value.objects[0]?.id ?? "");
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const labelOf = (id: string) => start.objects.find((o) => o.id === id)?.label ?? id;

  const toSvg = (e: { clientX: number; clientY: number }): Vec => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return { x: Math.round(p.x), y: Math.round(p.y) };
  };
  const setPos = (id: string, v: Vec) =>
    onChange({
      objects: value.objects.map((o) =>
        o.id === id ? { ...o, position: { x: clamp(v.x, 0, space.canvas.width), y: clamp(v.y, 0, space.canvas.height) } } : o,
      ),
    });
  const setPaint = (id: string, paint: string) => onChange({ objects: value.objects.map((o) => (o.id === id ? { ...o, paint } : o)) });

  const onKey = (id: string) => (e: KeyboardEvent) => {
    const o = value.objects.find((x) => x.id === id)!;
    const step = e.shiftKey ? 60 : 10;
    const moves: Record<string, Vec> = {
      ArrowLeft: { x: -step, y: 0 },
      ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step },
      ArrowDown: { x: 0, y: step },
    };
    const m = moves[e.key];
    if (m) {
      e.preventDefault();
      setPos(id, { x: o.position.x + m.x, y: o.position.y + m.y });
    }
  };

  const onBackgroundPointer = (e: PointerEvent<SVGSVGElement>) => {
    if (drag || !selected) return;
    if ((e.target as Element).closest(".car-editable")) return;
    setPos(selected, toSvg(e)); // tap-to-place
  };

  return (
    <div className="editor">
      <svg
        ref={svgRef}
        className="pit-canvas editable"
        viewBox={`0 0 ${space.canvas.width} ${space.canvas.height}`}
        onPointerUp={onBackgroundPointer}
        onPointerMove={(e) => {
          if (!drag) return;
          const p = toSvg(e);
          setPos(drag.id, { x: p.x - drag.dx, y: p.y - drag.dy });
        }}
        onPointerLeave={() => setDrag(null)}
        aria-label="Your expected result. Drag the car, use arrow keys, or tap the canvas to place it."
        role="group"
      >
        <Scene space={space} uid={uid}>
          {start.objects.map((p) => (
            <g key={"start" + p.id} transform={`translate(${p.position.x} ${p.position.y})`} style={{ color: "var(--muted)" }}>
              <CarShape paint={p.paint} label={p.label} outline uid={uid + p.id + "s"} />
            </g>
          ))}
          {value.objects.map((o) => (
            <g
              key={o.id}
              className={"car car-editable" + (selected === o.id ? " selected" : "")}
              style={{ transform: `translate(${o.position.x}px, ${o.position.y}px)` }}
              tabIndex={0}
              role="button"
              aria-label={`Car ${labelOf(o.id)} at ${slotName(space, o.position)}, ${paintName(space, o.paint)}. Arrow keys move it; hold Shift for larger steps.`}
              onKeyDown={onKey(o.id)}
              onFocus={() => setSelected(o.id)}
              onPointerDown={(e) => {
                e.stopPropagation();
                (e.currentTarget.ownerSVGElement ?? svgRef.current)?.setPointerCapture?.(e.pointerId);
                const p = toSvg(e);
                setSelected(o.id);
                setDrag({ id: o.id, dx: p.x - o.position.x, dy: p.y - o.position.y });
              }}
              onPointerUp={(e) => {
                e.stopPropagation();
                setDrag(null);
              }}
            >
              <rect x={-98} y={-52} width={196} height={104} rx={12} className="select-ring" />
              <CarShape paint={o.paint} label={labelOf(o.id)} uid={uid + o.id} />
            </g>
          ))}
        </Scene>
      </svg>
      <div className="editor-controls">
        {value.objects.map((o) => (
          <div key={o.id} className="editor-row">
            <span className="mono small">car {labelOf(o.id)}</span>
            <div role="group" aria-label={`Paint for car ${labelOf(o.id)}`} className="swatches">
              {(space.paints.length > 2 ? space.paints : [...space.paints, ...PALETTE_EXTRA(space)]).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={"swatch" + (o.paint === p.id ? " on" : "")}
                  aria-pressed={o.paint === p.id}
                  onClick={() => setPaint(o.id, p.id)}
                  title={p.name}
                >
                  <span style={{ background: p.hex }} aria-hidden="true" />
                  {p.name}
                </button>
              ))}
            </div>
            <div role="group" aria-label="Place at" className="slots">
              {space.positionSlots.map((s) => (
                <button key={s.name} type="button" className="chip" onClick={() => setPos(o.id, s.at)}>
                  Place {s.name}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function PALETTE_EXTRA(space: PitSpace) {
  const used = new Set(space.paints.map((p) => p.id));
  return PALETTE.filter((p) => !used.has(p.id)).slice(0, 2);
}
