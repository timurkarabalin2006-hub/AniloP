import type { ReactNode } from "react";
import type { AskResponse, ShiftAiSummary, ShiftReport } from "../types";
import { dayText, hm, nf, p1 } from "../utils/format";
import { AiNotes } from "./AiNotes";
import { lossBreakdown } from "./LossChart";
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
    <section className="panel p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {meta && <div className="text-sm text-[var(--muted)]">{meta}</div>}
      </div>
      {children}
    </section>
  );
}

export function Ring({ value, color, size = 84, stroke = 9 }: { value: number | null; color: string; size?: number; stroke?: number }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = value === null ? 0 : Math.max(0, Math.min(1, value)) * 100;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="shrink-0 -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={stroke} />
      <circle
        cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
        strokeDasharray={`${(v / 100) * c} ${c}`}
      />
    </svg>
  );
}

export function Factor({ label, value, hint, color }: { label: string; value: number | null; hint: string; color: string }) {
  return (
    <div className="panel flex items-center gap-4 p-4">
      <div className="relative">
        <Ring value={value} color={color} size={72} stroke={8} />
        <span className="absolute inset-0 grid place-items-center text-sm font-semibold num">{value === null ? "—" : Math.round(value * 100)}</span>
      </div>
      <div className="min-w-0">
        <div className="text-sm text-[var(--muted)]">{label}</div>
        <div className="text-2xl font-semibold num leading-tight">{value === null ? "—" : `${p1(value)} %`}</div>
        <div className="text-xs text-[var(--faint)] num">{hint}</div>
      </div>
    </div>
  );
}

export function Headline({ r }: { r: ShiftReport }) {
  const behind = r.shortfall > 0;
  const share = r.target_good ? Math.min(100, (r.good / r.target_good) * 100) : 0;
  const rows: [string, number | null, string][] = [
    ["Доступность", r.availability, "var(--r-setup)"],
    ["Производительность", r.performance, "var(--r-material)"],
    ["Качество", r.quality, "var(--good)"],
  ];
  return (
    <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
      <div className="panel p-6">
        <div className={`text-3xl font-semibold tracking-tight md:text-4xl ${behind ? "text-[var(--danger)]" : "text-[var(--good)]"}`}>
          {behind ? `Не хватило ${nf(r.shortfall, 0)} шт` : `План выполнен, +${nf(-r.shortfall, 0)} шт`}
        </div>
        <div className="mt-2 text-[var(--muted)] num">
          Годных {nf(r.good, 0)} из плана {nf(r.target_good, 0)}
        </div>
        <div className="mt-5 h-3 overflow-hidden rounded-full bg-[var(--surface-2)]">
          <div className="h-full rounded-full" style={{ width: `${share}%`, background: behind ? "var(--danger)" : "var(--good)" }} />
        </div>
      </div>
      <div className="panel flex items-center gap-6 p-6">
        <div className="relative shrink-0">
          <Ring value={r.oee} color="var(--accent)" size={112} stroke={11} />
          <div className="absolute inset-0 grid place-items-center text-center">
            <div>
              <div className="text-2xl font-semibold num leading-none">{p1(r.oee)}%</div>
              <div className="mt-1 text-xs text-[var(--muted)]">OEE</div>
            </div>
          </div>
        </div>
        <dl className="grid flex-1 gap-2 text-sm">
          {rows.map(([k, v, c]) => (
            <div key={k} className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-2 text-[var(--muted)]">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: c }} />
                {k}
              </dt>
              <dd className="font-semibold num">{v === null ? "—" : `${p1(v)} %`}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

function Losses({ r }: { r: ShiftReport }) {
  const b = lossBreakdown(r);
  const rows: [string, string, number][] = [
    ["Простои", `${nf(r.stop_min, 0)} мин`, b.stops],
    ["Медленная работа", `${nf(r.slow_cycles, 0)} медленных циклов`, b.speed],
    ["Брак", `${nf(r.rejected, 0)} шт`, b.scrap],
  ];
  if (b.nodata) rows.splice(1, 0, ["Нет данных со станка", `${nf(r.no_signal_min, 0)} мин`, b.nodata]);
  const top = Math.max(...rows.map((x) => x[2]), 1);
  return (
    <ul className="space-y-4">
      {rows.map(([name, hint, pcs]) => (
        <li key={name}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-medium">{name} <span className="text-sm font-normal text-[var(--faint)]">{hint}</span></span>
            <span className="font-semibold num">−{nf(pcs, 0)} шт</span>
          </div>
          <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
            <div className="h-full rounded-full bg-[var(--r-break)]" style={{ width: `${(pcs / top) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ShiftView(p: Props) {
  const r = p.report;
  if (!r) return <p className="p-10 text-sm text-[var(--muted)]">Загружаю смену…</p>;
  const base = `/api/shifts/${encodeURIComponent(r.machine_id)}/${encodeURIComponent(r.shift_id)}/report`;
  const review = r.stops.filter((s) => s.model.needs_review && !s.decision).length;

  return (
    <div className="space-y-5">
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
          <a href={`${base}.pdf`} download className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm hover:bg-[var(--surface-2)]">
            Скачать PDF
          </a>
          <a href={`${base}.xlsx`} download className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm hover:bg-[var(--surface-2)]">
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

      <Section title="Почему не хватило деталей" meta={<span className="num">максимум за смену {nf(r.theoretical_max, 0)} шт</span>}>
        <Losses r={r} />
      </Section>

      <Section
        title="Остановки"
        meta={
          <span>
            нажмите на остановку, чтобы увидеть причину
            {review > 0 && <span className="text-[var(--warn)]">, проверить {review}</span>}
          </span>
        }
      >
        <ShiftTimeline report={r} selectedStopId={p.selectedStopId} onSelectStop={p.onSelectStop} />
        <div className="mt-3 mb-5">
          <TimelineLegend categories={p.categories} />
        </div>
        <StopsTable report={r} selectedStopId={p.selectedStopId} onSelectStop={p.onSelectStop} />
        <div className="mt-6 border-t border-[var(--border)] pt-4">
          <div className="mb-3 flex items-baseline justify-between text-sm">
            <span className="font-medium">Минуты простоя по причинам</span>
            <span className="text-[var(--muted)] num">всего {nf(r.stop_min, 0)} мин, меняется после решения мастера</span>
          </div>
          <ReasonBars byReason={r.minutes_by_reason} />
        </div>
      </Section>

      <details className="panel group p-5">
        <summary className="cursor-pointer list-none text-lg font-semibold tracking-tight">
          Рекомендации и вопрос ИИ <span className="ml-2 text-sm font-normal text-[var(--muted)]">показать</span>
        </summary>
        <div className="mt-4">
          <AiNotes summary={p.summary} loading={p.loadingSummary} llmEnabled={p.llmEnabled} onAsk={p.onAsk} />
        </div>
      </details>
    </div>
  );
}
