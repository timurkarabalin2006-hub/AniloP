import type { ShiftReport, StopItem } from "../types";
import { hm, minutes, reasonColor } from "../utils/format";

interface Props {
  report: ShiftReport;
  selectedStopId?: string | null;
  onSelectStop?: (id: string) => void;
  /** границы всей смены (онлайн-режим: отчёт растёт, а шкала остаётся на всю смену) */
  bounds?: { start: string; end: string };
}

/** Часовые метки в местном времени смены (берём часы прямо из строки, без пересчёта поясов). */
function hourTicks(start: string, end: string) {
  const span = (new Date(end).getTime() - new Date(start).getTime()) / 60000;
  const startMin = Number(start.slice(11, 13)) * 60 + Number(start.slice(14, 16));
  const ticks: { left: number; label: string }[] = [];
  for (let m = Math.ceil(startMin / 60) * 60; m <= startMin + span; m += 60) {
    const h = Math.floor(m / 60) % 24;
    ticks.push({ left: ((m - startMin) / span) * 100, label: `${String(h).padStart(2, "0")}:00` });
  }
  return ticks;
}

/** Лента хода смены: серая работа, простои окрашены по причине, перерыв светлый. */
export function ShiftTimeline({ report, selectedStopId, onSelectStop, bounds }: Props) {
  const stopsById = new Map<string, StopItem>(report.stops.map((s) => [s.record_id, s]));
  const b = bounds ?? { start: report.start, end: report.end };
  const ticks = hourTicks(b.start, b.end);
  const t0 = new Date(b.start).getTime();
  const span = new Date(b.end).getTime() - t0 || 1;
  const pos = (seg: { start: string; end: string; left: number; width: number }) =>
    bounds
      ? {
          left: ((new Date(seg.start).getTime() - t0) / span) * 100,
          width: ((new Date(seg.end).getTime() - new Date(seg.start).getTime()) / span) * 100,
        }
      : { left: seg.left, width: seg.width };

  return (
    <figure className="m-0">
      <div className="relative h-16 w-full overflow-hidden rounded-lg bg-[var(--surface-2)]">
        {report.timeline.map((seg) => {
          const g = pos(seg);
          const style = { left: `${g.left}%`, width: `${Math.max(g.width, 0.25)}%` };
          if (seg.state === "STOP") {
            const stop = stopsById.get(seg.record_id);
            const cat = stop?.final_category ?? "не определено";
            const unknown = !stop || cat === "не определено";
            const active = selectedStopId === seg.record_id;
            const review = stop && stop.model.needs_review && !stop.decision;
            return (
              <button
                key={seg.record_id}
                type="button"
                onClick={() => onSelectStop?.(seg.record_id)}
                className={`absolute inset-y-0 border-x border-[var(--sheet)] transition-[filter] hover:brightness-110 ${unknown ? "hatch" : ""} ${active ? "ring-2 ring-inset ring-[var(--text)]" : ""}`}
                style={{ ...style, background: unknown ? undefined : reasonColor(cat) }}
                aria-label={`Остановка ${hm(seg.start)}–${hm(seg.end)}, ${cat}${review ? ", требует проверки" : ""}`}
                title={`${hm(seg.start)}–${hm(seg.end)}, ${stop ? minutes(stop.minutes) : ""}, ${cat}`}
              >
                {review && (
                  <span className="absolute left-1/2 top-1 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-[var(--sheet)]" />
                )}
              </button>
            );
          }
          const cls =
            seg.state === "RUN"
              ? "bg-[var(--run)]"
              : seg.state === "BREAK"
                ? "bg-[var(--break)]"
                : seg.state === "NO_SIGNAL"
                  ? "nosignal"
                  : "bg-[var(--surface-2)]";
          return <div key={seg.record_id} className={`absolute inset-y-0 ${cls}`} style={style} />;
        })}
      </div>
      <div className="relative mt-1.5 h-4 text-xs text-[var(--faint)] num" aria-hidden>
        {ticks.map((t, i) => (
          <span
            key={t.label}
            className={`absolute ${i % 2 && i !== ticks.length - 1 ? "hidden sm:inline" : ""}`}
            style={{
              left: `${t.left}%`,
              transform: i === 0 ? "none" : i === ticks.length - 1 ? "translateX(-100%)" : "translateX(-50%)",
            }}
          >
            {t.label}
          </span>
        ))}
      </div>
    </figure>
  );
}

export function TimelineLegend({ categories }: { categories: string[] }) {
  const items: [string, string, string?][] = [
    ["работа", "var(--run)"],
    ...categories.map((c) => [c, reasonColor(c)] as [string, string]),
    ["перерыв", "var(--break)"],
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--muted)]">
      {items.map(([label, color]) => (
        <li key={label} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} />
          {label}
        </li>
      ))}
    </ul>
  );
}
