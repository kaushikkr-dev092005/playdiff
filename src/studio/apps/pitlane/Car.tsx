import { paintHex } from "../../../adapters/pitlane/model.ts";

/** Original top-down vector race car. Nose points right. Roughly 160 x 76 units, centered on (0, 0). */
const BODY =
  "M -70 -9 C -70 -15 -64 -19 -56 -19 L -34 -21 C -26 -27 -14 -28 -4 -26 L 18 -18 C 30 -14 44 -10 58 -7 C 70 -5 80 -3 84 -1 L 84 1 C 80 3 70 5 58 7 C 44 10 30 14 18 18 L -4 26 C -14 28 -26 27 -34 21 L -56 19 C -64 19 -70 15 -70 9 Z";

export function CarShape({ paint, label, outline = false, uid }: { paint: string; label: string; outline?: boolean; uid: string }) {
  if (outline) {
    return (
      <g className="car-ghost" aria-hidden="true">
        <path d={BODY} fill="none" stroke="currentColor" strokeWidth={1.5} strokeDasharray="5 4" />
        <rect x={-82} y={-34} width={10} height={68} rx={2} fill="none" stroke="currentColor" strokeWidth={1.2} strokeDasharray="4 4" />
        <rect x={76} y={-36} width={9} height={72} rx={2} fill="none" stroke="currentColor" strokeWidth={1.2} strokeDasharray="4 4" />
      </g>
    );
  }
  const hex = paintHex(paint);
  return (
    <g>
      <defs>
        <linearGradient id={`sheen-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.38" />
          <stop offset="0.45" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.22" />
        </linearGradient>
      </defs>
      <ellipse cx={6} cy={10} rx={88} ry={36} fill="#1a1712" opacity={0.16} filter="url(#pd-soft)" />
      {/* wheels */}
      {[
        [-60, -40],
        [-60, 26],
        [34, -36],
        [34, 24],
      ].map(([x, y], i) => (
        <g key={i}>
          <rect x={x} y={y} width={28} height={14} rx={4} fill="#17181c" />
          <rect x={x! + 3} y={y! + 3} width={22} height={2} rx={1} fill="#3a3c44" />
        </g>
      ))}
      {/* suspension arms */}
      <path d="M -46 -26 L -30 -18 M -46 26 L -30 18 M 48 -22 L 30 -12 M 48 22 L 30 12" stroke="#2b2d33" strokeWidth={2.5} strokeLinecap="round" />
      {/* rear wing */}
      <rect x={-84} y={-34} width={12} height={68} rx={2} fill="#1e2026" />
      <rect x={-80} y={-34} width={3} height={68} fill={hex} opacity={0.9} />
      {/* body */}
      <path d={BODY} fill={hex} stroke="#14151a" strokeWidth={1.4} />
      <path d={BODY} fill={`url(#sheen-${uid})`} />
      {/* sidepod intakes */}
      <path d="M -6 -22 L 8 -17 L -6 -15 Z M -6 22 L 8 17 L -6 15 Z" fill="#14151a" opacity={0.75} />
      {/* center stripe */}
      <path d="M -66 -2.5 L 80 -1 L 80 1 L -66 2.5 Z" fill="#fbf8f1" opacity={0.85} />
      {/* front wing */}
      <rect x={76} y={-38} width={10} height={76} rx={2} fill="#1e2026" />
      <rect x={78} y={-38} width={3} height={76} fill={hex} />
      {/* cockpit and halo */}
      <ellipse cx={-14} cy={0} rx={17} ry={9.5} fill="#121318" />
      <path d="M -30 -7 C -18 -13 2 -12 6 0 C 2 12 -18 13 -30 7" fill="none" stroke="#3b3e47" strokeWidth={2.4} strokeLinecap="round" />
      <circle cx={-18} cy={0} r={4.2} fill={hex} stroke="#fbf8f1" strokeWidth={1} />
      {/* racing number roundel */}
      <circle cx={34} cy={0} r={11.5} fill="#fbf8f1" stroke="#14151a" strokeWidth={1.2} />
      <text x={34} y={4.2} textAnchor="middle" fontSize={12} fontWeight={700} fontFamily="var(--mono)" fill="#14151a">
        {label}
      </text>
    </g>
  );
}

export function SoftShadowDefs() {
  return (
    <defs>
      <filter id="pd-soft" x="-20%" y="-40%" width="140%" height="180%">
        <feGaussianBlur stdDeviation="5" />
      </filter>
      <pattern id="pd-grid" width="24" height="24" patternUnits="userSpaceOnUse">
        <circle cx="1" cy="1" r="0.9" fill="currentColor" opacity="0.22" />
      </pattern>
    </defs>
  );
}
