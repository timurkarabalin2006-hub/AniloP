import type { ShiftReport } from "../types";
import { hm, nf, reasonColor } from "../utils/format";

interface Props {
  report: ShiftReport;
  selectedStopId?: string | null;
  onSelectStop: (id: string) => void;
}

function Status({ stop }: { stop: ShiftReport["stops"][number] }) {
  if (stop.decision) return <span className="text-[var(--good)]">подтвердил мастер</span>;
  if (stop.model.conflict) return <span className="font-medium text-[var(--danger)]">записи противоречат</span>;
  if (stop.model.needs_review) return <span className="font-medium text-[var(--warn)]">нужна проверка</span>;
  return <span className="text-[var(--muted)]">определил ИИ</span>;
}

export function StopsTable({ report, selectedStopId, onSelectStop }: Props) {
  if (report.stops.length === 0) {
    return <p className="text-sm text-[var(--muted)]">Остановок не было.</p>;
  }
  return (
    <div className="-mx-2 overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-sm">
        <thead>
          <tr className="text-left text-xs text-[var(--muted)]">
            <th className="px-2 pb-2 font-medium">Время</th>
            <th className="px-2 pb-2 text-right font-medium">Мин</th>
            <th className="px-2 pb-2 font-medium">Станок</th>
            <th className="px-2 pb-2 font-medium">Мастер</th>
            <th className="px-2 pb-2 font-medium">Причина</th>
            <th className="px-2 pb-2 font-medium">Статус</th>
          </tr>
        </thead>
        <tbody>
          {report.stops.map((s) => {
            const active = s.record_id === selectedStopId;
            return (
              <tr
                key={s.record_id}
                onClick={() => onSelectStop(s.record_id)}
                className={`cursor-pointer border-t border-[var(--border)] align-top transition-colors hover:bg-[var(--surface)] ${active ? "bg-[var(--surface)]" : ""}`}
              >
                <td className="whitespace-nowrap px-2 py-2.5 num">
                  <button
                    type="button"
                    className="text-left font-medium hover:underline"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectStop(s.record_id);
                    }}
                  >
                    {hm(s.start)}–{hm(s.end)}
                  </button>
                </td>
                <td className="px-2 py-2.5 text-right num">{nf(s.minutes, 0)}</td>
                <td className="max-w-[220px] px-2 py-2.5 text-[var(--muted)]">{s.message?.text ?? "нет записи"}</td>
                <td className="max-w-[220px] px-2 py-2.5 text-[var(--muted)]">{s.note?.comment ?? "нет записи"}</td>
                <td className="whitespace-nowrap px-2 py-2.5">
                  <span className="inline-flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: reasonColor(s.final_category) }} />
                    {s.final_category}
                  </span>
                </td>
                <td className="whitespace-nowrap px-2 py-2.5 text-xs">
                  <Status stop={s} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ReasonBars({ byReason }: { byReason: Record<string, number> }) {
  const rows = Object.entries(byReason)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...rows.map(([, v]) => v));
  if (rows.length === 0) return <p className="text-sm text-[var(--muted)]">Простоев нет.</p>;
  return (
    <ul className="space-y-2.5">
      {rows.map(([k, v]) => (
        <li key={k} className="grid grid-cols-[120px_1fr_56px] items-center gap-3 text-sm">
          <span>{k}</span>
          <span className="h-2 rounded-sm bg-[var(--surface-2)]">
            <span
              className="grow block h-2 rounded-sm"
              style={{ width: `${(v / max) * 100}%`, background: reasonColor(k) }}
            />
          </span>
          <span className="text-right num">{nf(v, 0)} мин</span>
        </li>
      ))}
    </ul>
  );
}
