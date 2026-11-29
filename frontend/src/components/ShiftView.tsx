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
  return (
    <div className="grid gap-5 lg:grid-cols-[1.1fr_1.1fr_1.3fr]">
      <div className="panel p-5">
        <div className="text-sm text-[var(--muted)]">Годных деталей</div>
        <div className="mt-1 flex items-baseline gap-2">
          <span className="text-5xl font-semibold tracking-tight num">{nf(r.good, 0)}</span>
          <span className="text-lg text-[var(--muted)] num">из {nf(r.target_good, 0)}</span>
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-[var(--surface-2)]">
          <div className="h-full rounded-full" style={{ width: `${share}%`, background: behind ? "var(--danger)" : "var(--good)" }} />
        </div>
        <div className={`mt-2 text-sm font-medium num ${behind ? "text-[var(--danger)]" : "text-[var(--good)]"}`}>
          {behind ? `недодали ${nf(r.shortfall, 0)} шт` : `план выполнен, +${nf(-r.shortfall, 0)} шт`}
        </div>
        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-[var(--border)] pt-4 text-sm">
          {([
            ["Выпущено всего", nf(r.cycles_produced, 0)],
            ["Брак", nf(r.rejected, 0)],
            ["Работа", `${nf(r.run_min, 0)} мин`],
            ["Простой", `${nf(r.stop_min, 0)} мин`],
          ] as [string, string][]).map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-[var(--faint)]">{k}</dt>
              <dd className="font-medium num">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="panel flex items-center gap-5 p-5">
        <div className="relative">
          <Ring value={r.oee} color="var(--accent)" size={128} stroke={12} />
        </div>
        <div>
          <div className="text-sm text-[var(--muted)]">OEE</div>
          <div className="text-5xl font-semibold tracking-tight num leading-none">
            {p1(r.oee)}
            <span className="ml-1 text-2xl text-[var(--muted)]">%</span>
          </div>
          <div className="mt-2 text-sm text-[var(--muted)] num">максимум {nf(r.theoretical_max, 0)} шт</div>
        </div>
      </div>
      <div className="grid gap-3">
        <Factor label="Доступность" value={r.availability} hint={`простой ${nf(r.stop_min, 0)} мин`} color="var(--r-setup)" />
        <Factor label="Производительность" value={r.performance} hint={`${nf(r.slow_cycles, 0)} медленных циклов`} color="var(--r-material)" />
        <Factor label="Качество" value={r.quality} hint={`брак ${nf(r.rejected, 0)} шт`} color="var(--good)" />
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

      <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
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
