import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { LiveEvent, ShiftReport, ShiftSummaryItem } from "../types";
import { hm, nf, p1, reasonColor } from "../utils/format";
import { ShiftTimeline, TimelineLegend } from "./ShiftTimeline";
import { Factor, Section } from "./ShiftView";

interface LiveMonitorProps {
  shifts: ShiftSummaryItem[];
  categories: string[];
  theme: string;
  onToast: (msg: string) => void;
}

const STATE_LABELS: Record<string, string> = {
  RUN: "работы",
  STOP: "остановки",
  BREAK: "перерыва",
  NO_SIGNAL: "потери связи",
};

export function LiveMonitor({ shifts, categories, onToast }: LiveMonitorProps) {
  const shiftIds = Array.from(new Set(shifts.map((s) => s.shift_id)));
  const [selectedShift, setSelectedShift] = useState("S01");
  const [speed, setSpeed] = useState(120);
  const [runId, setRunId] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const [nowTime, setNowTime] = useState("--:--");
  const [eventCount, setEventCount] = useState(0);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [report, setReport] = useState<ShiftReport | null>(null);
  const [subtitle, setSubtitle] = useState("");
  const [bounds, setBounds] = useState<{ start: string; end: string } | undefined>(undefined);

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
        setBounds({ start: ss.start, end: ss.end });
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

  const status = !runId ? "Станок не запущен" : finished ? "Смена закончилась" : "Идёт смена";

  return (
    <div className="grid min-h-[calc(100vh-49px)] grid-cols-[minmax(0,1fr)] lg:grid-cols-[248px_minmax(0,1fr)]">
      <aside className="space-y-5 border-b border-[var(--border)] p-5 text-sm lg:border-b-0 lg:border-r">
        <div>
          <h2 className="font-semibold">Эмулятор ТПА</h2>
          <p className="mt-1 text-[var(--muted)]">
            Проигрывает записанную смену и шлёт события в систему так же, как реальный контроллер.
          </p>
        </div>
        <label className="block">
          <span className="mb-1 block text-[var(--muted)]">Смена</span>
          <select
            value={selectedShift}
            onChange={(e) => setSelectedShift(e.target.value)}
            className="w-full rounded-md border border-[var(--border)] bg-[var(--sheet)] px-2.5 py-2"
          >
            {(shiftIds.length ? shiftIds : ["S01"]).map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-[var(--muted)]">Скорость</span>
          <select
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
            className="w-full rounded-md border border-[var(--border)] bg-[var(--sheet)] px-2.5 py-2"
          >
            <option value={60}>в 60 раз, смена за 8 мин</option>
            <option value={120}>в 120 раз, смена за 4 мин</option>
            <option value={300}>в 300 раз, смена за 1,5 мин</option>
            <option value={900}>в 900 раз, смена за 30 с</option>
          </select>
        </label>
        <button
          type="button"
          onClick={handleStart}
          className="w-full rounded-md bg-[var(--text)] px-4 py-2.5 font-medium text-[var(--sheet)] hover:opacity-90"
        >
          {runId ? "Запустить заново" : "Запустить станок"}
        </button>
        <p className="text-xs text-[var(--faint)]">
          Реальный станок или плата подключаются к тому же адресу: POST /api/live/events.
        </p>
      </aside>

      <main className="min-w-0 bg-[var(--sheet)] px-4 py-7 md:px-10">
        <div className="mx-auto max-w-[1180px] space-y-8">
          <header className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Онлайн со станка</h1>
              <p className="mt-1 text-sm text-[var(--muted)]">{subtitle || "Выберите смену и запустите эмулятор."}</p>
            </div>
            <div className="text-right">
              <div className="text-4xl font-semibold tracking-tight num">{nowTime}</div>
              <div className="text-sm text-[var(--muted)] num">
                {status}
                {runId ? `, событий ${nf(eventCount, 0)}` : ""}
              </div>
            </div>
          </header>

          <div className="grid gap-x-10 gap-y-6 md:grid-cols-[auto_auto_1fr]">
            <div>
              <div className="text-sm text-[var(--muted)]">Выпущено по циклам</div>
              <div className="mt-0.5 text-4xl font-semibold md:text-5xl tracking-tight num">
                {report ? nf(report.cycles_produced, 0) : "0"}
              </div>
              <div className="mt-1 text-sm text-[var(--muted)]">деталей, брак узнаем от ОТК в конце смены</div>
            </div>
            <div className="md:border-l md:border-[var(--border)] md:pl-10">
              <div className="text-sm text-[var(--muted)]">OEE сейчас</div>
              <div className="mt-0.5 text-4xl font-semibold md:text-5xl tracking-tight num">
                {report ? p1(report.oee) : "0,0"}
                <span className="ml-1 text-2xl text-[var(--muted)]">%</span>
              </div>
              <div className="mt-1 text-sm text-[var(--muted)]">пересчитывается с каждым событием</div>
            </div>
            <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 md:border-l md:border-[var(--border)] md:pl-10">
              <Factor label="Доступность" value={report?.availability ?? 0} hint={`простой ${nf(report?.stop_min ?? 0, 0)} мин`} />
              <Factor label="Производительность" value={report?.performance ?? 0} hint="к идеальному циклу" />
              <Factor
                label="Качество"
                value={report && finished ? report.quality : null}
                hint={report && finished ? `брак ${nf(report.rejected, 0)} шт` : "после ОТК"}
              />
            </div>
          </div>

          <Section title="Ход смены" meta={runId ? `прошло ${Math.round(progressPct)} %` : undefined}>
            {report ? (
              <ShiftTimeline report={report} bounds={bounds} />
            ) : (
              <div className="h-14 rounded-md bg-[var(--surface-2)]" />
            )}
            <div className="mt-3">
              <TimelineLegend categories={categories} />
            </div>
          </Section>

          <div className="grid gap-8 lg:grid-cols-[1fr_1fr]">
            <Section title="Остановки" meta="причину ИИ ставит сразу, как приходит запись">
              {!report || report.stops.length === 0 ? (
                <p className="text-sm text-[var(--muted)]">Пока без остановок.</p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {report.stops.map((s) => (
                    <li key={s.record_id} className="space-y-1 py-3 text-sm">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-medium num">
                          {hm(s.start)}, {s.minutes < 1 && !finished ? "только что" : `${nf(s.minutes, 0)} мин`}
                        </span>
                        <span className="inline-flex items-center gap-2">
                          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: reasonColor(s.final_category) }} />
                          {s.final_category}
                        </span>
                      </div>
                      <p className="text-[var(--muted)]">Станок: {s.message?.text || "пока молчит"}</p>
                      <p className="text-[var(--muted)]">Мастер: {s.note?.comment || "запись ещё не поступила"}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="События" meta="новые сверху, отдельные циклы скрыты">
              {events.length === 0 ? (
                <p className="text-sm text-[var(--muted)]">Событий пока нет.</p>
              ) : (
                <ul className="max-h-96 divide-y divide-[var(--border)] overflow-y-auto text-sm">
                  {events.map((e) => {
                    const extra =
                      e.text ||
                      e.comment ||
                      (e.type === "quality" ? `выпуск ${nf(e.produced ?? 0, 0)}, брак ${nf(e.rejected ?? 0, 0)}` : "");
                    return (
                      <li key={e.id} className="grid grid-cols-[48px_1fr] gap-3 py-2">
                        <time className="text-[var(--faint)] num">{e.time.slice(11, 16)}</time>
                        <span>
                          {formatEventTitle(e)}
                          {extra && <span className="text-[var(--muted)]">: {extra}</span>}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Section>
          </div>
        </div>
      </main>
    </div>
  );
}
