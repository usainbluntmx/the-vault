"use client";

type Props = {
  series: number[];
  entry?: number;
  side?: 0 | 1 | -1;
  hidden?: boolean;
};

const W = 600;
const H = 240;

export default function Chart({ series, entry = 0, side = 0 }: Props) {
  const pts = series.slice(-180);
  if (pts.length < 2) return <div className="chart-empty" />;

  const vals = entry > 0 ? [...pts, entry] : pts;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const pad = (max - min) * 0.18 || Math.max(max * 0.001, 0.01);
  const lo = min - pad;
  const hi = max + pad;

  const x = (i: number) => (i / (pts.length - 1)) * W;
  const y = (p: number) => H - ((p - lo) / (hi - lo)) * H;

  const line = pts
    .map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p).toFixed(1)}`)
    .join(" ");
  const area = `${line} L${W},${H} L0,${H} Z`;

  const color = side === -1 ? "var(--alarm)" : "var(--acid)";
  const last = pts[pts.length - 1];
  const entryY = entry > 0 ? (y(entry) / H) * 100 : null;
  const lastY = (y(last) / H) * 100;

  return (
    <div className="chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="chart-svg"
        role="img"
        aria-label={`Price chart, current ${last.toFixed(2)}`}
      >
        <defs>
          <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>

        {[0.25, 0.5, 0.75].map((r) => (
          <line
            key={r}
            x1="0"
            x2={W}
            y1={H * r}
            y2={H * r}
            stroke="var(--line)"
            strokeWidth="1"
            strokeDasharray="2 8"
            opacity="0.55"
          />
        ))}

        <path d={area} fill="url(#fill)" />
        <path
          d={line}
          fill="none"
          stroke={color}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />

        {entry > 0 && (
          <line
            x1="0"
            x2={W}
            y1={y(entry)}
            y2={y(entry)}
            stroke="var(--muted)"
            strokeWidth="1"
            strokeDasharray="4 5"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>

      {entryY !== null && (
        <span className="chart-tag" style={{ top: `${entryY}%` }}>
          ENTRY
        </span>
      )}
      <span className="chart-dot" style={{ top: `${lastY}%`, background: color }} />
    </div>
  );
}
