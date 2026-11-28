import { useEffect, useState } from "react";
import { nf } from "../utils/format";

interface OeeRingsProps {
  oee: number;
  availability: number;
  performance: number;
  quality: number;
}

export function OeeRings({ oee, availability, performance, quality }: OeeRingsProps) {
  const [animated, setAnimated] = useState(false);

  useEffect(() => {
    setAnimated(false);
    const raf = requestAnimationFrame(() => setAnimated(true));
    return () => cancelAnimationFrame(raf);
  }, [oee, availability, performance, quality]);

  const rings = [
    { id: "a", radius: 108, value: availability, grad: ["var(--ring-a)", "#FF6482"] },
    { id: "p", radius: 86, value: performance, grad: ["var(--ring-p)", "#FFD60A"] },
    { id: "q", radius: 64, value: quality, grad: ["var(--ring-q)", "#64D2FF"] },
  ];

  return (
    <div className="relative flex h-60 w-60 shrink-0 items-center justify-center">
      <svg viewBox="0 0 240 240" className="h-full w-full -rotate-90" role="img" aria-label="Кольца OEE">
        <defs>
          {rings.map((r) => (
            <linearGradient key={r.id} id={`ring-grad-${r.id}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={r.grad[0]} />
              <stop offset="100%" stopColor={r.grad[1]} />
            </linearGradient>
          ))}
        </defs>
        {rings.map((r) => {
          const c = 2 * Math.PI * r.radius;
          const clamped = Math.max(0, Math.min(1, r.value));
          const offset = animated ? c * (1 - clamped) : c;
          return (
            <g key={r.id}>
              <circle
                cx="120"
                cy="120"
                r={r.radius}
                fill="none"
                stroke="var(--surface-2)"
                strokeWidth="15"
                opacity="0.7"
              />
              <circle
                cx="120"
                cy="120"
                r={r.radius}
                fill="none"
                stroke={`url(#ring-grad-${r.id})`}
                strokeWidth="15"
                strokeLinecap="round"
                strokeDasharray={c}
                strokeDashoffset={offset}
                style={{ transition: "stroke-dashoffset 0.9s cubic-bezier(0.22, 1, 0.36, 1)" }}
              />
            </g>
          );
        })}
      </svg>

      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-3xl font-semibold tracking-tight text-[var(--text)]">
          {nf(oee * 100, 1)}%
        </span>
        <span className="mt-0.5 text-[11px] font-medium uppercase tracking-wider text-[var(--muted)]">
          OEE смены
        </span>
      </div>
    </div>
  );
}
