import type { ReactNode } from "react";
import type { ShiftAiSummary, ShiftReport, StopItem } from "../types";
import { downloadFile } from "../api";
import { dayText, hm, nf, p1, reasonColor } from "../utils/format";
import { AiNotes } from "./AiNotes";
import { HourlySheet } from "./HourlySheet";
import { lossBreakdown } from "./LossChart";

interface Props {
  report: ShiftReport | null;
  summary: ShiftAiSummary | null;
  loadingSummary: boolean;
  categories: string[];
  theme: string;
  selectedStopId: string | null;
  onSelectStop: (id: string) => void;
}

export function Section({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 className="text-base font-semibold">{title}</h2>
        {meta && <div className="text-sm text-[var(--muted)]">{meta}</div>}
      </div>
      {children}
    </section>
  );
}

/** Показатель для онлайн-экрана. */
export function Factor({ label, value, hint }: { label: string; value: number | null; hint: string; color?: string }) {
  return (
    <div className="panel p-4">
      <div className="text-sm text-[var(--muted)]">{label}</div>
      <div className="mt-1 text-2xl font-semibold num">{value === null ? "—" : `${p1(value)} %`}</div>
      <div className="text-xs text-[var(--faint)] num">{hint}</div>
    </div>
  );
}

/** Табло смены как у Vorne: план, факт, недовыпуск, OEE. Цвет только у отклонения. */
export function Scoreboard({ r }: { r: ShiftReport }) {
  // Все четыре числа приходят готовыми из API (api/src/domain/oee.ts), здесь они только показываются.
  // План годных — поле target_good таблицы Shift (сменное задание, файл shifts.csv).
  // Факт годных = выпуск − брак. Выпуск и брак берутся из сводки ОТК (Shift.produced / rejected),
  //   а если сводки нет — из суммы деталей по циклам (таблица Cycle).
  // Недовыпуск = план годных − факт годных, не меньше нуля; при перевыполнении карточка показывает «Сверх плана».
  // OEE = Доступность × Производительность × Качество:
  //   Доступность = время работы / (плановое время − время без связи), по интервалам StateRecord;
  //   Производительность = выпуск × (идеальный цикл / число гнёзд) / время работы;
  //   Качество = годные / выпуск.
  const behind = r.shortfall > 0;
  const cell = "px-5 py-4 md:px-6";
  return (
    <div className="panel grid grid-cols-2 divide-[var(--border)] overflow-hidden md:grid-cols-4 md:divide-x">
      <div className={cell}>
        <div className="text-sm text-[var(--muted)]">План годных</div>
        <div className="mt-1 text-4xl font-semibold tracking-tight num">{nf(r.target_good, 0)}</div>
      </div>
      <div className={cell}>
        <div className="text-sm text-[var(--muted)]">Факт годных</div>
        <div className="mt-1 text-4xl font-semibold tracking-tight num">{nf(r.good, 0)}</div>
        <div className="mt-1 text-xs text-[var(--faint)] num">
          выпущено {nf(r.produced, 0)}, брак {nf(r.rejected, 0)}
        </div>
      </div>
      <div className={`${cell} ${behind ? "bg-[var(--danger-bg)]" : ""}`}>
        <div className="text-sm text-[var(--muted)]">{behind ? "Недовыпуск" : "Сверх плана"}</div>
        <div className={`mt-1 text-4xl font-semibold tracking-tight num ${behind ? "text-[var(--danger)]" : ""}`}>
          {behind ? "−" : "+"}
          {nf(Math.abs(r.shortfall || r.good - r.target_good), 0)}
        </div>
      </div>
      <div className={cell}>
        <div className="text-sm text-[var(--muted)]">OEE</div>
        {r.oee_defined === false ? (
          // данные неполные: цифру не выдаём за OEE смены, показываем покрытие и справочное значение
          <>
            <div className="mt-1 text-2xl font-semibold tracking-tight text-[var(--warn)]">не определён</div>
            <div className="mt-1 text-xs text-[var(--faint)] num" title={r.oee_note ?? undefined}>
              данные за {p1(r.data_coverage)} % смены · справочно {p1(r.oee)} %
            </div>
          </>
        ) : (
          <>
            <div className="mt-1 text-4xl font-semibold tracking-tight num">
              {p1(r.oee)}
              <span className="ml-0.5 text-xl text-[var(--muted)]">%</span>
            </div>
            <div className="mt-1 text-xs text-[var(--faint)] num">
              A {p1(r.availability)} · P {p1(r.performance)} · Q {p1(r.quality)}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Losses({ r }: { r: ShiftReport }) {
  const b = lossBreakdown(r);
  const rows: [string, string, number][] = [
    ["Остановки", `${nf(r.stop_min, 0)} мин · доступность ${p1(r.availability)} %`, b.stops],
    ["Медленные циклы", `${nf(r.slow_cycles, 0)} шт · производительность ${p1(r.performance)} %`, b.speed],
    ["Брак ОТК", `${nf(r.rejected, 0)} шт · качество ${p1(r.quality)} %`, b.scrap],
  ];
  if (b.nodata) rows.splice(1, 0, ["Нет связи со станком", `${nf(r.no_signal_min, 0)} мин`, b.nodata]);
  const total = rows.reduce((a, x) => a + x[2], 0) || 1;
  return (
    <div>
      <div className="mb-4 flex h-2 overflow-hidden rounded-full bg-[var(--surface-2)]">
        {rows.map(([n, , v], i) => (
          <div
            key={n}
            style={{ width: `${(v / total) * 100}%`, opacity: 1 - i * 0.25 }}
            className="bg-[var(--muted)]"
          />
        ))}
      </div>
      <ul className="divide-y divide-[var(--border)]">
        {rows.map(([name, hint, pcs]) => (
          <li key={name} className="flex items-baseline justify-between gap-3 py-2.5">
            <div>
              <div className="font-medium">{name}</div>
              <div className="text-xs text-[var(--faint)] num">{hint}</div>
            </div>
            <div className="font-semibold num">−{nf(pcs, 0)} шт</div>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-[var(--faint)] num">
        Максимум за смену при идеальном цикле — {nf(r.theoretical_max, 0)} шт.
      </p>
    </div>
  );
}

/**
 * Замедления: серии циклов медленнее нормы. Остановок нет, станок «работает»,
 * поэтому эту потерю мастер обычно не видит — показываем, когда и сколько деталей она съела.
 */
function SlowList({ r }: { r: ShiftReport }) {
  const series = r.slow_series ?? [];
  if (!series.length) return <p className="text-sm text-[var(--muted)]">Станок работал в норме цикла.</p>;
  return (
    <ul className="space-y-2">
      {series.map((x) => (
        <li key={x.start} className="rounded-md border border-[var(--border)] px-3 py-2.5 text-sm">
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-medium num">
              {hm(x.start)}–{hm(x.end)}
            </span>
            <span className="font-medium text-[var(--danger)] num">−{nf(x.lost_units, 0)} шт</span>
          </div>
          <div className="mt-0.5 text-xs text-[var(--muted)] num">
            {nf(x.cycles, 0)} циклов по {nf(x.cycle_s, 0)} с вместо {nf(x.ideal_cycle_s, 0)} с · скорость{" "}
            {nf(x.speed_pct, 0)} % · потеряно {nf(x.lost_min, 1)} мин
          </div>
        </li>
      ))}
    </ul>
  );
}

function StopStatus({ s }: { s: StopItem }) {
  if (s.decision) return <span className="text-[var(--muted)]">подтвердил мастер</span>;
  if (s.model.conflict) return <span className="text-[var(--warn)]">записи расходятся — уточните</span>;
  if (s.model.needs_review) return <span className="text-[var(--warn)]">нужна проверка</span>;
  return <span className="text-[var(--faint)]">определил ИИ</span>;
}

function StopList({
  r,
  selected,
  onSelect,
}: {
  r: ShiftReport;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  if (!r.stops.length) return <p className="text-sm text-[var(--muted)]">Остановок не было.</p>;
  const byReason = Object.entries(r.minutes_by_reason).filter(([, v]) => v > 0);
  return (
    <div>
      <ul className="space-y-2">
        {r.stops.map((s) => (
          <li key={s.record_id}>
            <button
              type="button"
              onClick={() => onSelect(s.record_id)}
              className={`grid w-full grid-cols-[auto_1fr_auto] items-center gap-x-3 rounded-md border px-3 py-2.5 text-left transition-colors hover:bg-[var(--surface)] ${selected === s.record_id ? "border-[var(--text)]" : "border-[var(--border)]"}`}
            >
              <span className="h-8 w-1 rounded-full" style={{ background: reasonColor(s.final_category) }} />
              <span className="min-w-0">
                <span className="block font-medium num">
                  {hm(s.start)}–{hm(s.end)}{" "}
                  <span className="font-normal text-[var(--muted)]">· {s.final_category}</span>
                </span>
                <span className="block truncate text-xs">
                  <StopStatus s={s} />
                </span>
              </span>
              <span className="font-semibold num">{nf(s.minutes, 0)} мин</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-4 border-t border-[var(--border)] pt-3">
        <div className="mb-2 flex justify-between text-xs text-[var(--faint)] num">
          <span>Минуты по причинам</span>
          <span>всего {nf(r.stop_min, 0)} мин</span>
        </div>
        <ul className="space-y-1 text-sm">
          {byReason.map(([k, v]) => (
            <li key={k} className="flex items-center justify-between">
              <span className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full" style={{ background: reasonColor(k) }} />
                {k}
              </span>
              <span className="num">{nf(v, 0)} мин</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function ShiftView(p: Props) {
  const r = p.report;
  if (!r) return <p className="p-10 text-sm text-[var(--muted)]">Загружаю смену…</p>;
  const base = `/api/shifts/${encodeURIComponent(r.machine_id)}/${encodeURIComponent(r.shift_id)}/report`;
  const review = r.stops.filter((s) => s.model.needs_review && !s.decision).length;
  const btn =
    "rounded-md border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--text)]";

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-4 pb-1">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Смена {r.shift_id} · {r.machine_id}
          </h1>
          <p className="mt-1 text-sm text-[var(--muted)] num">
            {r.product} · {dayText(r.start)} · {hm(r.start)}–{hm(r.end)} · плановое время {nf(r.planned_min, 0)} мин
          </p>
        </div>
        <div className="flex gap-2">
          {(["pdf", "xlsx"] as const).map((ext) => (
            <button
              key={ext}
              type="button"
              className={btn}
              onClick={() =>
                downloadFile(`${base}.${ext}`, `${r.machine_id}_${r.shift_id}.${ext}`).catch((e) =>
                  window.alert(e instanceof Error ? e.message : "Не удалось скачать отчёт"),
                )
              }
            >
              {ext === "pdf" ? "PDF" : "Excel"}
            </button>
          ))}
        </div>
      </header>

      {r.warnings.length > 0 && (
        <div className="rounded-md border border-[var(--warn)]/40 px-4 py-3 text-sm text-[var(--warn)]">
          {r.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </div>
      )}

      <Scoreboard r={r} />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Section
          title="Смена по часам"
          meta={
            <span className="num">
              работа {nf(r.run_min, 0)} мин · остановки {nf(r.stop_min, 0)} мин
            </span>
          }
        >
          <HourlySheet report={r} selectedStopId={p.selectedStopId} onSelectStop={p.onSelectStop} />
        </Section>
        <div className="space-y-4">
          <Section
            title="Остановки"
            meta={review > 0 ? <span className="text-[var(--warn)]">проверить {review}</span> : undefined}
          >
            <StopList r={r} selected={p.selectedStopId} onSelect={p.onSelectStop} />
          </Section>
          <Section
            title="Замедления"
            meta={
              r.slow_series?.length ? (
                <span className="num">
                  −
                  {nf(
                    r.slow_series.reduce((a, x) => a + x.lost_units, 0),
                    0,
                  )}{" "}
                  шт
                </span>
              ) : undefined
            }
          >
            <SlowList r={r} />
          </Section>
          <Section title="Куда ушли детали">
            <Losses r={r} />
          </Section>
        </div>
      </div>

      <details className="panel p-5">
        <summary className="cursor-pointer text-base font-semibold">Разбор смены</summary>
        <div className="mt-4">
          <AiNotes summary={p.summary} loading={p.loadingSummary} />
        </div>
      </details>
    </div>
  );
}
