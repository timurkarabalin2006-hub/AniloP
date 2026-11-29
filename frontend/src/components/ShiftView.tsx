import type { ReactNode } from "react";
import type { AskResponse, ShiftAiSummary, ShiftReport } from "../types";
import { dayText, hm, nf, p1 } from "../utils/format";
import { AiNotes } from "./AiNotes";
import { LossChart } from "./LossChart";
import { ShiftTimeline, TimelineLegend } from "./ShiftTimeline";
import { ReasonBars, StopsTable } from "./StopsTable";

interface Props {
  report: ShiftReport | null;
  summary: ShiftAiSummary | null;
  loadingSummary: boolean;
  categories: string[];
  llmEnabled: boolean;
  theme: string;
  selectedStopId: string | null;
  onSelectStop: (id: string) => void;
  onAsk: (q: string) => Promise<AskResponse>;
}

export function Section({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-[var(--border)] pt-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {meta && <div className="text-sm text-[var(--muted)]">{meta}</div>}
      </div>
      {children}
    </section>
  );
}

export function Factor({ label, value, hint }: { label: string; value: number | null; hint: string }) {
  return (
    <div>
      <div className="text-sm text-[var(--muted)]">{label}</div>
      <div className="mt-0.5 text-2xl font-semibold num">{value === null ? "—" : `${p1(value)} %`}</div>
      <div className="mt-0.5 text-xs text-[var(--faint)]">{hint}</div>
    </div>
  );
}

export function Headline({ r }: { r: ShiftReport }) {
  const behind = r.shortfall > 0;
  return (
    <div className="grid gap-x-10 gap-y-6 md:grid-cols-[auto_auto_1fr]">
      <div>
        <div className="text-sm text-[var(--muted)]">Годных деталей</div>
        <div className="mt-0.5 flex items-baseline gap-2">
          <span className="text-4xl font-semibold md:text-5xl tracking-tight num">{nf(r.good, 0)}</span>
          <span className="text-lg text-[var(--muted)] num">из {nf(r.target_good, 0)}</span>
        </div>
        <div className={`mt-1 text-sm font-medium num ${behind ? "text-[var(--danger)]" : "text-[var(--good)]"}`}>
          {behind ? `недодали ${nf(r.shortfall, 0)} шт` : `план выполнен, +${nf(-r.shortfall, 0)} шт`}
        </div>
      </div>
      <div className="md:border-l md:border-[var(--border)] md:pl-10">
        <div className="text-sm text-[var(--muted)]">OEE</div>
        <div className="mt-0.5 text-4xl font-semibold md:text-5xl tracking-tight num">
          {p1(r.oee)}
          <span className="ml-1 text-2xl text-[var(--muted)]">%</span>
        </div>
        <div className="mt-1 text-sm text-[var(--muted)] num">максимум за смену {nf(r.theoretical_max, 0)} шт</div>
      </div>
      <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 md:border-l md:border-[var(--border)] md:pl-10">
        <Factor label="Доступность" value={r.availability} hint={`простой ${nf(r.stop_min, 0)} мин`} />
        <Factor label="Производительность" value={r.performance} hint={`${nf(r.slow_cycles, 0)} медленных циклов`} />
        <Factor label="Качество" value={r.quality} hint={`брак ${nf(r.rejected, 0)} шт`} />
      </div>
    </div>
  );
}

export function ShiftView(p: Props) {
  const r = p.report;
  if (!r) return <p className="p-10 text-sm text-[var(--muted)]">Загружаю смену…</p>;
  const base = `/api/shifts/${encodeURIComponent(r.machine_id)}/${encodeURIComponent(r.shift_id)}/report`;
  const review = r.stops.filter((s) => s.model.needs_review && !s.decision).length;

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Смена {r.shift_id}, {r.machine_id}
          </h1>
          <p className="mt-1 text-sm text-[var(--muted)] num">
            {r.product}, {dayText(r.start)}, {hm(r.start)}–{hm(r.end)}, в плане {nf(r.planned_min, 0)} мин без перерыва
          </p>
        </div>
        <div className="flex gap-2">
          <a href={`${base}.pdf`} download className="rounded-md border border-[var(--border)] bg-[var(--sheet)] px-3 py-1.5 text-sm hover:bg-[var(--surface)]">
            Скачать PDF
          </a>
          <a href={`${base}.xlsx`} download className="rounded-md border border-[var(--border)] bg-[var(--sheet)] px-3 py-1.5 text-sm hover:bg-[var(--surface)]">
            Скачать Excel
          </a>
        </div>
      </header>

      {r.warnings.length > 0 && (
        <div className="rounded-md border border-[var(--warn)]/40 bg-[var(--warn)]/10 px-4 py-3 text-sm">
          {r.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </div>
      )}

      <Headline r={r} />

      <Section
        title="Ход смены"
        meta={
          <span className="num">
            работа {nf(r.run_min, 0)} мин, простой {nf(r.stop_min, 0)} мин
            {review > 0 && <span className="text-[var(--warn)]">, проверить {review}</span>}
          </span>
        }
      >
        <ShiftTimeline report={r} selectedStopId={p.selectedStopId} onSelectStop={p.onSelectStop} />
        <div className="mt-3">
          <TimelineLegend categories={p.categories} />
        </div>
      </Section>

      <div className="grid gap-8 lg:grid-cols-[1.5fr_1fr]">
        <Section title="Куда ушёл выпуск" meta="в деталях">
          <LossChart report={r} theme={p.theme} />
        </Section>
        <Section title="Простой по причинам">
          <ReasonBars byReason={r.minutes_by_reason} />
          <p className="mt-4 text-xs text-[var(--faint)]">
            Мастер может поменять причину в карточке остановки. Минуты перейдут в новую причину, OEE не изменится.
          </p>
        </Section>
      </div>

      <Section title="Остановки" meta="нажмите на строку, чтобы разобрать">
        <StopsTable report={r} selectedStopId={p.selectedStopId} onSelectStop={p.onSelectStop} />
      </Section>

      <Section title="Разбор смены">
        <AiNotes summary={p.summary} loading={p.loadingSummary} llmEnabled={p.llmEnabled} onAsk={p.onAsk} />
      </Section>
    </div>
  );
}
