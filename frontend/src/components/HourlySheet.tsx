import type { ShiftReport, StopItem } from "../types";
import { hm, nf, reasonColor } from "../utils/format";

interface Props {
  report: ShiftReport;
  selectedStopId: string | null;
  onSelectStop: (id: string) => void;
}

const ms = (iso: string) => new Date(iso).getTime();

/**
 * Сменный лист по часам — так смену видит мастер в Evocon / на табло Vorne:
 * в каждой строке час работы (серый), остановки (цвет причины), перерыв (штрих),
 * и сколько деталей сделали против часовой нормы.
 */
export function HourlySheet({ report, selectedStopId, onSelectStop }: Props) {
  const rows = report.hourly ?? [];
  const stops = new Map<string, StopItem>(report.stops.map((s) => [s.record_id, s]));
  const fact = rows.reduce((a, h) => a + h.produced, 0);
  const plan = rows.reduce((a, h) => a + h.target, 0);
  const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + nf(Math.abs(n), 0);

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[620px] border-collapse text-sm">
        <thead>
          <tr className="text-left text-xs text-[var(--faint)]">
            <th className="w-16 pb-2 font-normal">Час</th>
            <th className="pb-2 font-normal">Что делал станок</th>
            <th className="w-24 pb-2 text-right font-normal">Сделали</th>
            <th className="w-20 pb-2 text-right font-normal">Норма</th>
            <th className="w-24 pb-2 text-right font-normal">Отклонение</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((h) => {
            const t0 = ms(h.hour);
            const span = 3600_000;
            const diff = h.produced - h.target;
            const segs = report.timeline
              .map((seg) => {
                const a = Math.max(ms(seg.start), t0);
                const b = Math.min(ms(seg.end), t0 + span);
                return b > a ? { seg, left: ((a - t0) / span) * 100, width: ((b - a) / span) * 100 } : null;
              })
              .filter(Boolean) as { seg: ShiftReport["timeline"][number]; left: number; width: number }[];
            return (
              <tr key={h.hour} className="border-t border-[var(--border)]">
                <td className="py-2.5 pr-3 font-medium num text-[var(--muted)]">{hm(h.hour)}</td>
                <td className="py-2.5 pr-4">
                  <div className="relative h-7 overflow-hidden rounded-[3px] bg-[var(--surface-2)]">
                    {segs.map(({ seg, left, width }) => {
                      const style = { left: `${left}%`, width: `${width}%` };
                      if (seg.state === "STOP") {
                        const st = stops.get(seg.record_id);
                        const cat = st?.final_category ?? "не определено";
                        const active = selectedStopId === seg.record_id;
                        const review = st && st.model.needs_review && !st.decision;
                        return (
                          <button
                            key={seg.record_id}
                            type="button"
                            onClick={() => onSelectStop(seg.record_id)}
                            className={`absolute inset-y-0 flex items-center justify-center text-[11px] font-medium text-white/95 hover:brightness-110 ${active ? "ring-2 ring-inset ring-[var(--text)]" : ""}`}
                            style={{ ...style, background: reasonColor(cat) }}
                            title={`${hm(seg.start)}–${hm(seg.end)}, ${cat}`}
                            aria-label={`Остановка ${hm(seg.start)}–${hm(seg.end)}, ${cat}`}
                          >
                            {width > 22 && (
                              <span className="truncate px-1">
                                {cat}
                                {review ? " ?" : ""}
                              </span>
                            )}
                          </button>
                        );
                      }
                      const cls =
                        seg.state === "RUN"
                          ? "bg-[var(--run)]"
                          : seg.state === "BREAK"
                            ? "hatch-break"
                            : seg.state === "NO_SIGNAL"
                              ? "nosignal"
                              : "";
                      return (
                        <div key={seg.record_id} className={`absolute inset-y-0 ${cls}`} style={style}>
                          {seg.state === "BREAK" && width > 22 && (
                            <span className="absolute inset-0 grid place-items-center text-[11px] text-[var(--muted)]">
                              перерыв
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </td>
                <td className="py-2.5 text-right font-semibold num">{nf(h.produced, 0)}</td>
                <td className="py-2.5 text-right num text-[var(--muted)]">{nf(h.target, 0)}</td>
                <td
                  className={`py-2.5 text-right font-medium num ${diff < 0 ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}
                >
                  {sign(diff)}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="text-sm">
          <tr className="border-t-2 border-[var(--border)] text-[var(--muted)]">
            <td colSpan={2} className="pt-3">
              Выпущено по циклам
            </td>
            <td className="pt-3 text-right num">{nf(fact, 0)}</td>
            <td className="pt-3 text-right num">{nf(plan, 0)}</td>
            <td className="pt-3 text-right num">{sign(fact - plan)}</td>
          </tr>
          <tr className="text-[var(--muted)]">
            <td colSpan={2} className="pt-1.5">
              Брак по сводке ОТК
            </td>
            <td className="pt-1.5 text-right num">−{nf(report.rejected, 0)}</td>
            <td />
            <td className="pt-1.5 text-right num">−{nf(report.rejected, 0)}</td>
          </tr>
          <tr className="font-semibold">
            <td colSpan={2} className="pt-2">
              Годных за смену
            </td>
            <td className="pt-2 text-right num">{nf(report.good, 0)}</td>
            <td className="pt-2 text-right num">{nf(report.target_good, 0)}</td>
            <td className={`pt-2 text-right num ${report.good < report.target_good ? "text-[var(--danger)]" : ""}`}>
              {sign(report.good - report.target_good)}
            </td>
          </tr>
        </tfoot>
      </table>
      <p className="mt-3 text-xs text-[var(--faint)]">
        Сделали — детали по циклам станка, брак ОТК вычитается в конце смены. Норма — план годных на рабочие минуты
        часа. Нажмите на остановку, чтобы разобрать причину.
      </p>
    </div>
  );
}
