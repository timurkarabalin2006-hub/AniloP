import { AlertTriangle, CheckCircle2, Clock, FileDown, FileSpreadsheet } from "lucide-react";
import type { AskResponse, ShiftAiSummary, ShiftReport, ShiftSummaryItem } from "../types";
import { dayText, hm, nf, pct, reasonColor } from "../utils/format";
import { useReveal } from "../hooks/useReveal";
import { OeeRings } from "./OeeRings";
import { ChartsSection } from "./ChartsSection";
import { AiPanel } from "./AiPanel";

interface ShiftDashboardProps {
  report: ShiftReport | null;
  shifts: ShiftSummaryItem[];
  summary: ShiftAiSummary | null;
  loadingSummary: boolean;
  theme: "dark" | "light";
  selectedStopId: string | null;
  onSelectShift: (key: string) => void;
  onSelectStop: (stopId: string) => void;
  onAsk: (question: string) => Promise<AskResponse>;
}

const STATE_COLORS: Record<string, string> = {
  RUN: "bg-[#30D158]",
  STOP: "bg-[#FF375F] cursor-pointer hover:brightness-110",
  BREAK: "bg-[#636366]/50",
  NO_SIGNAL: "bg-[#48484A]/60",
};

export function ShiftDashboard({
  report,
  shifts,
  summary,
  loadingSummary,
  theme,
  selectedStopId,
  onSelectShift,
  onSelectStop,
  onAsk,
}: ShiftDashboardProps) {
  const chartsReveal = useReveal<HTMLElement>();
  const workReveal = useReveal<HTMLElement>();
  const tableReveal = useReveal<HTMLElement>();

  if (!report) {
    return (
      <div className="mx-auto max-w-6xl px-5 py-20 text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Нет данных смены</h1>
        <p className="mt-2 text-sm text-[var(--muted)]">Загрузите выгрузку CSV или ZIP в верхнем меню.</p>
      </div>
    );
  }

  return (
    <main className="mx-auto max-w-6xl space-y-10 px-5 py-10">
      {/* Hero */}
      <section className="space-y-6">
        <div className="text-center max-w-2xl mx-auto">
          <p className="text-xs font-semibold uppercase tracking-widest text-[var(--accent)]">
            {report.machine_id} · {dayText(report.start)}
          </p>
          <h1 className="mt-2 text-4xl font-semibold tracking-tight sm:text-5xl">
            Смена {report.shift_id}
          </h1>
          <p className="mt-2.5 text-sm text-[var(--muted)]">
            {report.product} · {hm(report.start)}–{hm(report.end)} · плановое время{" "}
            {nf(report.planned_min, 0)} мин (перерывы не входят)
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {(
              [
                ["pdf", "Отчёт PDF", FileDown],
                ["xlsx", "Отчёт Excel", FileSpreadsheet],
              ] as const
            ).map(([ext, label, Icon]) => (
              <a
                key={ext}
                href={`/api/shifts/${encodeURIComponent(report.machine_id)}/${encodeURIComponent(report.shift_id)}/report.${ext}`}
                download
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-4 py-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-2)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </a>
            ))}
          </div>
        </div>

        {report.warnings.length > 0 && (
          <div className="space-y-2">
            {report.warnings.map((w, i) => (
              <div
                key={i}
                className="flex items-center gap-2.5 rounded-2xl bg-[var(--warn)]/12 px-4 py-3 text-xs text-[var(--warn)]"
              >
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        <div className="apple-card p-6 sm:p-8">
          <div className="flex flex-col items-center gap-8 lg:flex-row lg:items-center">
            <OeeRings
              oee={report.oee}
              availability={report.availability}
              performance={report.performance}
              quality={report.quality}
            />

            <div className="w-full flex-1 space-y-6">
              <div className="flex flex-wrap items-baseline justify-between gap-4">
                <div>
                  <span className="text-4xl font-semibold tracking-tight sm:text-5xl">
                    {nf(report.good, 0)}
                  </span>
                  <span className="ml-2.5 text-sm text-[var(--muted)]">
                    годных из плана {nf(report.target_good, 0)}
                  </span>
                </div>
                <span
                  className={`rounded-full px-3.5 py-1 text-xs font-medium ${
                    report.shortfall > 0
                      ? "bg-[var(--danger)]/15 text-[var(--danger)]"
                      : "bg-[var(--good)]/15 text-[var(--good)]"
                  }`}
                >
                  {report.shortfall > 0
                    ? `Недовыпуск ${nf(report.shortfall, 0)} шт`
                    : "План выполнен"}
                </span>
              </div>

              <div className="grid gap-3.5 sm:grid-cols-3">
                <div className="rounded-2xl bg-[var(--bg)] p-4 border border-[var(--border)]">
                  <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                    <span className="h-2 w-2 rounded-full bg-[var(--ring-a)]" />
                    Доступность (A)
                  </div>
                  <div className="mt-1.5 text-2xl font-semibold tracking-tight">
                    {pct(report.availability)}
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--muted)]">
                    работа {nf(report.run_min, 0)} из{" "}
                    {nf(report.planned_min - report.no_signal_min, 0)} мин
                  </p>
                </div>

                <div className="rounded-2xl bg-[var(--bg)] p-4 border border-[var(--border)]">
                  <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                    <span className="h-2 w-2 rounded-full bg-[var(--ring-p)]" />
                    Производительность (P)
                  </div>
                  <div className="mt-1.5 text-2xl font-semibold tracking-tight">
                    {pct(report.performance)}
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--muted)]">
                    {nf(report.produced, 0)} шт · медл. циклов {report.slow_cycles}
                  </p>
                </div>

                <div className="rounded-2xl bg-[var(--bg)] p-4 border border-[var(--border)]">
                  <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                    <span className="h-2 w-2 rounded-full bg-[var(--ring-q)]" />
                    Качество (Q)
                  </div>
                  <div className="mt-1.5 text-2xl font-semibold tracking-tight">
                    {pct(report.quality)}
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--muted)]">
                    брак {nf(report.rejected, 0)} шт из {nf(report.produced, 0)}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ECharts Section */}
      <section
        ref={chartsReveal.ref}
        className={`reveal ${chartsReveal.visible ? "visible" : ""}`}
      >
        <ChartsSection report={report} theme={theme} />
      </section>

      {/* Timeline + Stops + AI */}
      <section
        ref={workReveal.ref}
        className={`reveal ${workReveal.visible ? "visible" : ""} grid gap-5 lg:grid-cols-[1.45fr_1fr]`}
      >
        <div className="apple-card p-6 space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold tracking-tight">Хронология и остановки</h2>
            <span className="text-xs text-[var(--muted)]">
              простой {nf(report.stop_min, 0)} мин
            </span>
          </div>

          {/* Timeline bar */}
          <div>
            <div className="relative h-8 w-full overflow-hidden rounded-xl bg-[var(--surface-2)]">
              {report.timeline.map((seg) => (
                <button
                  key={seg.record_id}
                  type="button"
                  disabled={seg.state !== "STOP"}
                  onClick={() => seg.state === "STOP" && onSelectStop(seg.record_id)}
                  title={`${hm(seg.start)}–${hm(seg.end)} (${seg.state})`}
                  style={{ left: `${seg.left}%`, width: `${seg.width}%` }}
                  className={`absolute inset-y-0 transition-all ${STATE_COLORS[seg.state] || "bg-zinc-500"} ${
                    selectedStopId === seg.record_id ? "ring-2 ring-white z-10" : ""
                  }`}
                />
              ))}
            </div>
            <div className="mt-2.5 flex flex-wrap gap-4 text-[11px] text-[var(--muted)]">
              <span className="inline-flex items-center gap-1.5">
                <i className="h-2 w-2 rounded-full bg-[#30D158]" /> работа
              </span>
              <span className="inline-flex items-center gap-1.5">
                <i className="h-2 w-2 rounded-full bg-[#FF375F]" /> остановка
              </span>
              <span className="inline-flex items-center gap-1.5">
                <i className="h-2 w-2 rounded-full bg-[#636366]" /> перерыв
              </span>
              <span className="inline-flex items-center gap-1.5">
                <i className="h-2 w-2 rounded-full bg-[#48484A]" /> нет связи
              </span>
            </div>
          </div>

          {/* Stops list */}
          <div className="space-y-2.5">
            {report.stops.length === 0 ? (
              <p className="py-6 text-center text-sm text-[var(--muted)]">
                Остановок в эту смену не было.
              </p>
            ) : (
              report.stops.map((st) => {
                const needsReview = !st.decision && st.model.needs_review;
                return (
                  <button
                    key={st.record_id}
                    type="button"
                    onClick={() => onSelectStop(st.record_id)}
                    className={`w-full rounded-2xl bg-[var(--bg)] p-4 text-left transition-all border ${
                      needsReview
                        ? "border-[var(--warn)]/60 hover:border-[var(--warn)]"
                        : "border-[var(--border)] hover:border-[var(--accent)]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        <Clock className="h-3.5 w-3.5 text-[var(--muted)]" />
                        <span>{hm(st.start)}</span>
                        <span className="text-xs font-normal text-[var(--muted)]">
                          {nf(st.minutes, 0)} мин
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        {st.model.conflict && (
                          <span className="rounded-full bg-[var(--warn)]/15 px-2 py-0.5 text-[10px] font-medium text-[var(--warn)]">
                            противоречие
                          </span>
                        )}
                        <span
                          className="rounded-full px-2.5 py-0.5 text-[11px] font-medium text-white"
                          style={{ backgroundColor: reasonColor(st.final_category) }}
                        >
                          {st.final_category}
                        </span>
                      </div>
                    </div>

                    <div className="mt-2.5 grid gap-1.5 text-xs sm:grid-cols-2">
                      <p className="text-[var(--muted)]">
                        <span className="font-medium text-[var(--text)]">Станок: </span>
                        {st.message?.text || "сообщения нет"}
                      </p>
                      <p className="text-[var(--muted)]">
                        <span className="font-medium text-[var(--text)]">Мастер: </span>
                        {st.note?.comment || "заметки нет"}
                      </p>
                    </div>

                    <div className="mt-2 flex items-center gap-1.5 text-[11px]">
                      {st.decision ? (
                        <span className="inline-flex items-center gap-1 text-[var(--good)]">
                          <CheckCircle2 className="h-3 w-3" /> Подтверждено мастером
                        </span>
                      ) : needsReview ? (
                        <span className="text-[var(--warn)]">Требует проверки мастера</span>
                      ) : (
                        <span className="text-[var(--muted)]">
                          ИИ уверен на {Math.round(st.model.confidence * 100)}%
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <AiPanel summary={summary} loadingSummary={loadingSummary} onAsk={onAsk} />
      </section>

      {/* All shifts table */}
      <section
        ref={tableReveal.ref}
        className={`reveal ${tableReveal.visible ? "visible" : ""} apple-card p-6`}
      >
        <h2 className="text-lg font-semibold tracking-tight">Все смены</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border)] text-[var(--muted)]">
                <th className="py-2.5 pr-4 font-medium">Смена</th>
                <th className="py-2.5 pr-4 font-medium">Станок</th>
                <th className="py-2.5 pr-4 font-medium">Изделие</th>
                <th className="py-2.5 pr-4 font-medium">Дата</th>
                <th className="py-2.5 pr-4 text-right font-medium">OEE</th>
                <th className="py-2.5 pr-4 text-right font-medium">A</th>
                <th className="py-2.5 pr-4 text-right font-medium">P</th>
                <th className="py-2.5 pr-4 text-right font-medium">Q</th>
                <th className="py-2.5 pr-4 text-right font-medium">Годные / план</th>
                <th className="py-2.5 text-right font-medium">Простой</th>
              </tr>
            </thead>
            <tbody>
              {shifts.map((s) => (
                <tr
                  key={s.key}
                  onClick={() => {
                    onSelectShift(s.key);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className={`cursor-pointer border-b border-[var(--border)]/60 transition-colors hover:bg-[var(--surface-2)]/60 ${
                    s.key === report.key ? "bg-[var(--accent)]/10" : ""
                  }`}
                >
                  <td className="py-3 pr-4 font-semibold">
                    {s.shift_id}
                    {s.warnings > 0 && (
                      <span className="ml-2 rounded-full bg-[var(--warn)]/15 px-2 py-0.5 text-[10px] font-normal text-[var(--warn)]">
                        замечания
                      </span>
                    )}
                  </td>
                  <td className="py-3 pr-4">{s.machine_id}</td>
                  <td className="py-3 pr-4 text-[var(--muted)]">{s.product}</td>
                  <td className="py-3 pr-4 text-[var(--muted)]">{dayText(s.date)}</td>
                  <td className="py-3 pr-4 text-right font-semibold">{pct(s.oee)}</td>
                  <td className="py-3 pr-4 text-right">{pct(s.availability)}</td>
                  <td className="py-3 pr-4 text-right">{pct(s.performance)}</td>
                  <td className="py-3 pr-4 text-right">{pct(s.quality)}</td>
                  <td className="py-3 pr-4 text-right">
                    {nf(s.good, 0)} / {nf(s.target_good, 0)}
                  </td>
                  <td className="py-3 text-right">{nf(s.stop_min, 0)} мин</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
