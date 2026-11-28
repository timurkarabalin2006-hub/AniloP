import { useEffect, useRef, useState } from "react";
import { Play, Radio } from "lucide-react";
import { api } from "../api";
import type { LiveEvent, ShiftReport, ShiftSummaryItem } from "../types";
import { nf, pct, reasonColor } from "../utils/format";

interface LiveMonitorProps {
  shifts: ShiftSummaryItem[];
  canEdit: boolean;
  onToast: (msg: string) => void;
}

const STATE_LABELS: Record<string, string> = {
  RUN: "работы",
  STOP: "остановки",
  BREAK: "перерыва",
  NO_SIGNAL: "потери связи",
};

export function LiveMonitor({ shifts, canEdit, onToast }: LiveMonitorProps) {
  const shiftIds = Array.from(new Set(shifts.map((s) => s.shift_id)));
  const [selectedShift, setSelectedShift] = useState("S01");
  const [speed, setSpeed] = useState(120);
  const [runId, setRunId] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const [nowTime, setNowTime] = useState("--:--");
  const [eventCount, setEventCount] = useState(0);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [report, setReport] = useState<ShiftReport | null>(null);
  const [subtitle, setSubtitle] = useState(
    "Эмулятор ТПА проигрывает реальную смену и шлёт события в реальном времени. Экран пересчитывает OEE на лету."
  );

  const lastIdRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const boundsRef = useRef<{ start: number; end: number } | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, []);

  const poll = async (activeRunId: string) => {
    try {
      const data = await api.pollLive(activeRunId, lastIdRef.current);
      if (!data.ready || !data.report) return;
      lastIdRef.current = data.last_id;

      const ss = data.events.find((e) => e.type === "shift_start");
      if (ss && ss.start && ss.end) {
        boundsRef.current = { start: new Date(ss.start).getTime(), end: new Date(ss.end).getTime() };
        setSubtitle(
          `${ss.machine_id}, изделие «${ss.product}», план ${nf(ss.target_good ?? 0, 0)} годных.`
        );
      }

      if (data.events.length > 0) {
        setEvents((prev) => [...data.events.slice().reverse(), ...prev].slice(0, 60));
      }
      if (data.now) setNowTime(data.now.slice(11, 16));
      if (typeof data.event_count === "number") setEventCount(data.event_count);
      setReport(data.report);

      if (data.finished) {
        setFinished(true);
        if (timerRef.current) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
      }
    } catch {
      // ignore transient polling error
    }
  };

  const handleStart = async () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    lastIdRef.current = 0;
    boundsRef.current = null;
    setEvents([]);
    setReport(null);
    setFinished(false);
    setNowTime("--:--");
    setEventCount(0);

    try {
      const res = await api.startLive(selectedShift, speed);
      setRunId(res.run_id);
      timerRef.current = window.setInterval(() => poll(res.run_id), 700);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Не удалось запустить эмулятор");
    }
  };

  const progressPct = (() => {
    if (finished) return 100;
    if (!boundsRef.current || !report || nowTime === "--:--") return 0;
    const { start, end } = boundsRef.current;
    const span = end - start;
    if (span <= 0) return 0;
    const lastSeg = report.timeline[report.timeline.length - 1];
    if (!lastSeg) return 0;
    return Math.min(100, Math.max(0, ((new Date(lastSeg.end).getTime() - start) / span) * 100));
  })();

  const formatEventTitle = (e: LiveEvent) => {
    if (e.type === "state_start") return `Начало ${STATE_LABELS[e.state ?? ""] ?? e.state}`;
    if (e.type === "state_end") return `Конец ${STATE_LABELS[e.state ?? ""] ?? e.state}`;
    return (
      {
        shift_start: "Смена началась",
        shift_end: "Смена закончилась",
        message: "Станок сообщает",
        note: "Мастер записал",
        quality: "Сводка ОТК",
      }[e.type] ?? e.type
    );
  };

  return (
    <main className="mx-auto max-w-6xl space-y-8 px-5 py-10">
      <section className="text-center max-w-2xl mx-auto space-y-3">
        <div className="inline-flex items-center gap-2 rounded-full bg-[var(--surface)] px-3.5 py-1 text-xs font-medium text-[var(--accent)]">
          <Radio className="h-3.5 w-3.5" />
          Потоковая телеметрия
        </div>
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
          {finished && report
            ? `Смена ${selectedShift} прошла · OEE ${pct(report.oee, 1)}`
            : runId
            ? `Станок работает · ${selectedShift}`
            : "Онлайн со станка"}
        </h1>
        <p className="text-sm text-[var(--muted)]">{subtitle}</p>

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
          <select
            aria-label="Смена для эмуляции"
            value={selectedShift}
            onChange={(e) => setSelectedShift(e.target.value)}
            className="rounded-full bg-[var(--surface)] px-4 py-2 text-xs font-medium text-[var(--text)] border border-[var(--border)]"
          >
            {(shiftIds.length ? shiftIds : ["S01"]).map((id) => (
              <option key={id} value={id}>
                Смена {id}
              </option>
            ))}
          </select>

          <select
            aria-label="Скорость эмуляции"
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
            className="rounded-full bg-[var(--surface)] px-4 py-2 text-xs font-medium text-[var(--text)] border border-[var(--border)]"
          >
            <option value={60}>×60 (за 8 мин)</option>
            <option value={120}>×120 (за 4 мин)</option>
            <option value={300}>×300 (за 1,5 мин)</option>
            <option value={900}>×900 (за 30 с)</option>
          </select>

          <button
            type="button"
            disabled={!canEdit}
            onClick={handleStart}
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors"
          >
            <Play className="h-3.5 w-3.5" />
            {runId ? "Запустить заново" : "Запустить станок"}
          </button>
        </div>
      </section>

      <section className="apple-card p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <div>
            <span className="text-4xl font-semibold tracking-tight">{nowTime}</span>
            <span className="ml-3 text-xs text-[var(--muted)]">
              время на станке · {nf(eventCount, 0)} событий
            </span>
          </div>
          <div className="text-right">
            <span className="text-xs text-[var(--muted)] block">OEE сейчас</span>
            <span className="text-3xl font-semibold tracking-tight text-[var(--accent)]">
              {report ? pct(report.oee, 1) : "—"}
            </span>
          </div>
        </div>

        <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
          <div
            className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="grid gap-3.5 sm:grid-cols-4">
          <div className="rounded-2xl bg-[var(--bg)] p-4 border border-[var(--border)]">
            <span className="text-xs text-[var(--muted)]">Выпущено по циклам</span>
            <div className="mt-1 text-2xl font-semibold">
              {report ? nf(report.cycles_produced, 0) : "—"}
            </div>
            <p className="text-[11px] text-[var(--muted)]">деталей</p>
          </div>
          <div className="rounded-2xl bg-[var(--bg)] p-4 border border-[var(--border)]">
            <span className="text-xs text-[var(--muted)]">Доступность</span>
            <div className="mt-1 text-2xl font-semibold">
              {report ? pct(report.availability, 1) : "—"}
            </div>
            <p className="text-[11px] text-[var(--muted)]">
              простой {report ? nf(report.stop_min, 0) : 0} мин
            </p>
          </div>
          <div className="rounded-2xl bg-[var(--bg)] p-4 border border-[var(--border)]">
            <span className="text-xs text-[var(--muted)]">Производительность</span>
            <div className="mt-1 text-2xl font-semibold">
              {report ? pct(report.performance, 1) : "—"}
            </div>
            <p className="text-[11px] text-[var(--muted)]">к идеальному циклу</p>
          </div>
          <div className="rounded-2xl bg-[var(--bg)] p-4 border border-[var(--border)]">
            <span className="text-xs text-[var(--muted)]">Качество</span>
            <div className="mt-1 text-2xl font-semibold">
              {report && finished ? pct(report.quality, 1) : "—"}
            </div>
            <p className="text-[11px] text-[var(--muted)]">
              {report && finished
                ? `${nf(report.good, 0)} годных · брак ${nf(report.rejected, 0)}`
                : "ОТК в конце смены"}
            </p>
          </div>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[1.35fr_1fr]">
        <section className="apple-card p-6">
          <h2 className="text-lg font-semibold tracking-tight">События со станка</h2>
          <p className="mt-0.5 text-xs text-[var(--muted)]">Новые события сверху (отдельные циклы скрыты).</p>
          <ul className="mt-4 max-h-96 space-y-2 overflow-y-auto pr-1">
            {events.length === 0 ? (
              <li className="py-8 text-center text-xs text-[var(--muted)]">
                Нажмите «Запустить станок», чтобы начать эмуляцию.
              </li>
            ) : (
              events.map((e) => {
                const extra =
                  e.text ||
                  e.comment ||
                  (e.type === "quality"
                    ? `выпуск ${nf(e.produced ?? 0, 0)}, брак ${nf(e.rejected ?? 0, 0)}`
                    : "");
                return (
                  <li
                    key={e.id}
                    className="flex items-baseline gap-3 rounded-xl bg-[var(--bg)] px-3.5 py-2.5 text-xs border border-[var(--border)]"
                  >
                    <time className="font-mono text-[var(--muted)]">{e.time.slice(11, 16)}</time>
                    <div>
                      <span className="font-semibold text-[var(--text)]">{formatEventTitle(e)}</span>
                      {extra && <span className="text-[var(--muted)]">: {extra}</span>}
                    </div>
                  </li>
                );
              })
            )}
          </ul>
        </section>

        <aside className="apple-card p-6">
          <h2 className="text-lg font-semibold tracking-tight">Остановки</h2>
          <p className="mt-0.5 text-xs text-[var(--muted)]">
            ИИ определяет причину сразу при поступлении записи.
          </p>
          <div className="mt-4 space-y-2.5">
            {!report || report.stops.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--muted)]">
                Пока станок работает без остановок.
              </p>
            ) : (
              report.stops.map((s) => (
                <div
                  key={s.record_id}
                  className="rounded-2xl bg-[var(--bg)] p-3.5 text-xs border border-[var(--border)] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">
                      {s.start.slice(11, 16)} ·{" "}
                      {s.minutes < 1 && !finished ? "только что" : `${nf(s.minutes, 0)} мин`}
                    </span>
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[10px] font-medium text-white"
                      style={{ backgroundColor: reasonColor(s.final_category) }}
                    >
                      {s.final_category}
                    </span>
                  </div>
                  <p className="text-[var(--muted)]">
                    Станок: {s.message?.text || "пока молчит"}
                  </p>
                  <p className="text-[var(--muted)]">
                    Мастер: {s.note?.comment || "запись ещё не поступила"}
                  </p>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}
