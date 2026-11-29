import type { ShiftSummaryItem } from "../types";
import { nf, p1 } from "../utils/format";

interface Props {
  shifts: ShiftSummaryItem[];
  selectedKey: string;
  onSelect: (key: string) => void;
}

/** Список смен слева: как журнал. Цвет только у проблем. */
export function ShiftRail({ shifts, selectedKey, onSelect }: Props) {
  return (
    <nav aria-label="Смены" className="text-sm">
      <div className="mb-2 flex items-baseline justify-between px-2">
        <h2 className="font-semibold">Смены</h2>
        <span className="text-xs text-[var(--faint)]">OEE, %</span>
      </div>
      <ul className="flex gap-1 overflow-x-auto pb-1 lg:block lg:space-y-0.5 lg:overflow-visible lg:pb-0">
        {shifts.map((s) => {
          const active = s.key === selectedKey;
          return (
            <li key={s.key} className="shrink-0 lg:shrink">
              <button
                type="button"
                onClick={() => onSelect(s.key)}
                aria-current={active ? "true" : undefined}
                className={`grid w-44 grid-cols-[1fr_auto] lg:w-full items-center gap-x-3 rounded-lg px-3 py-2 text-left transition-colors ${active ? "bg-[var(--surface)] shadow-[inset_3px_0_0_var(--accent)]" : "hover:bg-[var(--sheet)]"}`}
              >
                <span className="font-medium">
                  {s.shift_id} <span className="font-normal text-[var(--muted)]">{s.machine_id}</span>
                </span>
                <span
                  className={`text-right font-medium num ${s.oee_defined === false ? "text-[var(--faint)]" : ""}`}
                  title={s.oee_defined === false ? "OEE не определён: неполные данные" : undefined}
                >
                  {s.oee_defined === false ? "—" : p1(s.oee)}
                </span>
                <span className="text-xs text-[var(--faint)]">
                  {s.product}
                  {s.warnings > 0 && <span className="text-[var(--warn)]">, есть пропуски данных</span>}
                </span>
                <span
                  className={`text-right text-xs num ${s.shortfall > 0 ? "text-[var(--danger)]" : "text-[var(--faint)]"}`}
                >
                  {s.shortfall > 0 ? `−${nf(s.shortfall, 0)}` : s.shortfall < 0 ? `+${nf(-s.shortfall, 0)}` : "план"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
