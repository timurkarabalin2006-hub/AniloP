import type { LiveProcess } from "../types";
import { nf } from "../utils/format";

/** Параметры процесса: подпись, единица, допуск от нормы и что значит выход за него. */
const PARAMS: { key: string; label: string; unit: string; tol: number; digits: number; risk: string }[] = [
  {
    key: "inj_bar",
    label: "Давление впрыска",
    unit: "бар",
    tol: 50,
    digits: 0,
    risk: "недолив, возможна течь в гидросистеме",
  },
  { key: "cushion_mm", label: "Подушка", unit: "мм", tol: 1, digits: 2, risk: "утяжины, плохое питание материалом" },
  {
    key: "melt_c",
    label: "Температура расплава",
    unit: "°C",
    tol: 5,
    digits: 1,
    risk: "облой и подгар, перегрев зоны",
  },
  {
    key: "mold_c",
    label: "Температура формы",
    unit: "°C",
    tol: 5,
    digits: 1,
    risk: "пусковой брак или долгое охлаждение",
  },
];

/** Сколько последних циклов смотреть, чтобы заметить уход параметра от нормы. */
const WATCH = 3;

function Sparkline({ values, norm, tol }: { values: number[]; norm?: number; tol: number }) {
  const W = 220;
  const H = 44;
  if (values.length < 2) return <div className="h-11" />;
  const lo = Math.min(...values, norm !== undefined ? norm - tol : Infinity);
  const hi = Math.max(...values, norm !== undefined ? norm + tol : -Infinity);
  const span = hi - lo || 1;
  const x = (i: number) => (i / (values.length - 1)) * W;
  const y = (v: number) => H - 2 - ((v - lo) / span) * (H - 4);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-11 w-full" preserveAspectRatio="none" aria-hidden="true">
      {norm !== undefined && (
        <>
          <rect
            x={0}
            y={y(norm + tol)}
            width={W}
            height={Math.max(0, y(norm - tol) - y(norm + tol))}
            fill="var(--surface-2)"
          />
          <line x1={0} x2={W} y1={y(norm)} y2={y(norm)} stroke="var(--border)" strokeDasharray="3 3" />
        </>
      )}
      <polyline points={pts} fill="none" stroke="var(--text)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Параметры процесса живого станка: график по последним циклам, норма с допуском, брак по циклам. */
export function ProcessPanel({ process }: { process: LiveProcess }) {
  const recent = process.recent;
  const last = recent[recent.length - 1];
  const withScrap = recent.filter((c) => c.rejected !== null);
  const scrap = withScrap.reduce((a, c) => a + (c.rejected ?? 0), 0);
  const made = withScrap.reduce((a, c) => a + c.produced, 0);

  // параметр вне допуска во всех последних циклах — устойчивый уход, а не случайный выброс
  const drifting = PARAMS.filter((p) => {
    const norm = process.norms[p.key];
    const tail = recent.slice(-WATCH).map((c) => c.params[p.key]);
    return (
      norm !== undefined && tail.length === WATCH && tail.every((v) => v !== undefined && Math.abs(v - norm) > p.tol)
    );
  });

  if (!last) return <p className="text-sm text-[var(--muted)]">Ждём первый цикл со станка.</p>;

  return (
    <div className="space-y-5">
      {drifting.length > 0 && (
        <div className="rounded-md border border-[var(--warn)] bg-[var(--surface-2)] px-4 py-3 text-sm" role="alert">
          <b className="text-[var(--warn)]">Параметры уходят от нормы — риск брака и остановки:</b>{" "}
          {drifting
            .map((p) => {
              const v = last.params[p.key];
              return `${p.label.toLowerCase()} ${nf(v, p.digits)} ${p.unit} при норме ${nf(process.norms[p.key], p.digits)} (${p.risk})`;
            })
            .join("; ")}
          .
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {PARAMS.filter((p) => recent.some((c) => c.params[p.key] !== undefined)).map((p) => {
          const values = recent.map((c) => c.params[p.key]).filter((v): v is number => v !== undefined);
          const v = values[values.length - 1];
          const norm = process.norms[p.key];
          const off = norm !== undefined && Math.abs(v - norm) > p.tol;
          return (
            <div key={p.key} className="rounded-md border border-[var(--border)] px-4 py-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm text-[var(--muted)]">{p.label}</span>
                <span className={`text-lg font-semibold num ${off ? "text-[var(--warn)]" : ""}`}>
                  {nf(v, p.digits)} <span className="text-xs font-normal text-[var(--muted)]">{p.unit}</span>
                </span>
              </div>
              <Sparkline values={values} norm={norm} tol={p.tol} />
              <div className="text-xs text-[var(--faint)] num">
                {norm !== undefined
                  ? `норма ${nf(norm, p.digits)} ± ${nf(p.tol, p.digits === 2 ? 1 : 0)} ${p.unit}`
                  : "норма не задана"}
              </div>
            </div>
          );
        })}
      </div>

      {withScrap.length > 0 && (
        <div>
          <div className="mb-1.5 flex items-baseline justify-between text-sm">
            <span className="text-[var(--muted)]">Брак по циклам (автоотбраковка)</span>
            <span className="num">
              {nf(scrap, 0)} шт из {nf(made, 0)} ({nf(made ? (scrap / made) * 100 : 0, 1)} %)
            </span>
          </div>
          <div className="flex h-6 items-end gap-px" aria-label="Брак по последним циклам">
            {withScrap.map((c) => (
              <div
                key={c.cycle_no}
                title={`цикл ${c.cycle_no}: брак ${c.rejected} из ${c.produced}`}
                className="flex-1 rounded-sm"
                style={{
                  height: c.rejected ? `${Math.max(35, (c.rejected / c.produced) * 100)}%` : "18%",
                  background: c.rejected ? "var(--danger)" : "var(--border)",
                }}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
