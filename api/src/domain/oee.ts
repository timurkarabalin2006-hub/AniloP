/**
 * Расчёт OEE смены и сборка остановок.
 *
 * OEE = Доступность × Производительность × Качество
 *   Доступность        = время работы / плановое время (учтённое данными)
 *   Производительность = идеальное время на выпуск / время работы
 *   Качество           = годные / выпуск
 *
 * Плановое время берётся из shifts.planned_seconds (перерыв уже вычтен).
 * Минуты остановки — по границам STOP (так требует кейс).
 */
import { toIso } from "./time";
import { CATEGORIES, Shift, State, shiftKey } from "./types";

export interface StopMessage {
  record_id: string;
  time: string;
  text: string;
}
export interface StopNote {
  record_id: string;
  start: string;
  end: string;
  comment: string;
  overlap_min: number;
}

export interface Stop {
  record_id: string;
  start: string;
  end: string;
  minutes: number;
  message: StopMessage | null;
  note: StopNote | null;
}

export interface ShiftReport {
  key: string;
  machine_id: string;
  shift_id: string;
  product: string;
  start: string;
  end: string;
  source: string;
  planned_min: number;
  run_min: number;
  stop_min: number;
  no_signal_min: number;
  break_min: number;
  data_coverage: number; // доля планового времени, покрытая сигналом
  produced: number;
  rejected: number;
  good: number;
  quality_scope: string;
  target_good: number;
  shortfall: number; // недовыпуск = план годных − факт
  theoretical_max: number; // предел при идеальном цикле
  ideal_min: number;
  availability: number;
  performance: number;
  quality: number;
  oee: number;
  /**
   * OEE смены определён, только если данные полные: связь была всю смену и ОТК посчитал весь выпуск.
   * Иначе oee — справочная величина по покрытому сигналом времени, а не OEE смены.
   */
  oee_defined: boolean;
  /** Почему OEE не определён (для мастера); null — данные полные */
  oee_note: string | null;
  cycles_count: number;
  cycles_produced: number;
  slow_cycles: number; // циклы длиннее идеального более чем на 5 %
  slow_loss_min: number; // потери времени на замедленных циклах
  warnings: string[];
  stops: Stop[];
  timeline: { record_id: string; state: string; start: string; end: string; left: number; width: number }[];
  hourly: HourRow[]; // почасовой сменный лист
  slow_series: SlowSeries[]; // серии замедленных циклов
}

/**
 * Серия замедленных циклов: станок работает, но медленнее нормы.
 * Остановок нет, поэтому такую потерю мастер обычно не видит — её показывает система.
 */
export interface SlowSeries {
  start: string; // начало первого медленного цикла
  end: string; // конец последнего
  cycles: number;
  cycle_s: number; // типичная (медианная) длительность цикла в серии
  ideal_cycle_s: number;
  speed_pct: number; // скорость относительно нормы: 75 = на 25 % медленнее
  lost_min: number; // потерянное время
  lost_units: number; // недоделанные изделия
}

/** Минимум подряд медленных циклов, чтобы считать это замедлением, а не единичным выбросом. */
export const SLOW_MIN_CYCLES = 5;
/** Цикл медленный, если длиннее нормы больше чем на 5 %. */
export const SLOW_FACTOR = 1.05;

/** Строка почасового сменного листа (как у мастера на бумаге). */
export interface HourRow {
  hour: string;
  start: string;
  end: string;
  run_min: number;
  stop_min: number;
  break_min: number;
  no_signal_min: number;
  produced: number;
  slow_cycles: number;
  target: number; // почасовая норма годных
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

/** Округление до чётного, как round() в Python: 2.5 → 2, 3.5 → 4. */
const roundHalfEven = (x: number) => {
  const f = Math.floor(x);
  const diff = x - f;
  if (Math.abs(diff - 0.5) > 1e-9) return Math.round(x);
  return f % 2 === 0 ? f : f + 1;
};
const HOUR = 3_600_000;
const overlap = (a0: number, a1: number, b0: number, b1: number) =>
  Math.max(0, (Math.min(a1, b1) - Math.max(a0, b0)) / 1000);
const clip = (st: State, s: Shift) => overlap(st.start, st.end, s.start, s.end);
const pct0 = (x: number) => `${Math.round(x * 100)}%`;

/** Сообщение станка внутри [start, end); заметка мастера с наибольшим перекрытием. */
export function matchStop(stop: State, s: Shift): [StopMessage | null, StopNote | null] {
  const msg = s.messages.find((m) => stop.start <= m.time && m.time < stop.end) ?? null;
  let best = null as Shift["notes"][number] | null;
  let bestOv = 0;
  for (const n of s.notes) {
    const ov = overlap(stop.start, stop.end, n.start, n.end);
    if (ov > bestOv) [best, bestOv] = [n, ov];
  }
  return [
    msg && { record_id: msg.recordId, time: toIso(msg.time, s.tz), text: msg.text },
    best && {
      record_id: best.recordId,
      start: toIso(best.start, s.tz),
      end: toIso(best.end, s.tz),
      comment: best.comment,
      overlap_min: round(bestOv / 60, 1),
    },
  ];
}

export function compute(s: Shift): ShiftReport {
  const warnings: string[] = [];
  const sec: Record<string, number> = { RUN: 0, STOP: 0, BREAK: 0, NO_SIGNAL: 0 };
  for (const st of s.states) sec[st.state] = (sec[st.state] ?? 0) + clip(st, s);

  const planned = s.plannedSeconds;
  const covered = planned - sec.NO_SIGNAL;
  const run = covered - sec.STOP;
  if (Math.abs(run - sec.RUN) > 60)
    warnings.push(
      `Время RUN по журналу (${Math.round(sec.RUN / 60)} мин) расходится с расчётом план − остановки (${Math.round(run / 60)} мин).`,
    );
  if (sec.NO_SIGNAL > 0)
    warnings.push(
      `Потеря связи ${Math.round(sec.NO_SIGNAL / 60)} мин: показатели рассчитаны по покрытому сигналом времени (${pct0(covered / planned)} смены).`,
    );

  const cycProd = s.cycles.reduce((a, c) => a + c.produced, 0);
  let produced: number, rejected: number, scope: string;
  // брак по автоотбраковке контроллера (живой станок); в CSV кейса у циклов его нет
  const sensorRejected = s.cycles.some((c) => c.rejected !== undefined)
    ? s.cycles.reduce((a, c) => a + (c.rejected ?? 0), 0)
    : null;
  if (s.produced === null && sensorRejected !== null) {
    [produced, rejected, scope] = [cycProd, sensorRejected, "cycles_sensor"];
    warnings.push("Брак — по автоотбраковке контроллера; итог уточнит сводка ОТК.");
  } else if (s.produced === null) {
    [produced, rejected, scope] = [cycProd, 0, "cycles_only"];
    warnings.push("Нет сводки ОТК: выпуск взят по циклам, брак неизвестен.");
  } else {
    [produced, rejected, scope] = [s.produced, s.rejected ?? 0, s.qualityScope || "whole_shift"];
    if (scope === "whole_shift" && s.cycles.length && cycProd !== produced)
      warnings.push(`Выпуск по циклам (${cycProd}) не совпадает со сводкой ОТК (${produced}).`);
    if (scope === "observed_cycles_only")
      warnings.push("Сводка ОТК только по зарегистрированным циклам — выпуск за время без связи не учтён.");
  }
  const good = produced - rejected;

  const perItem = s.idealCycleS / s.activeCavities;
  const ideal = produced * perItem;
  const availability = covered ? run / covered : 0;
  const performance = run ? ideal / run : 0;
  const quality = produced ? good / produced : 0;
  const oee = availability * performance * quality;

  // OEE смены определён только по полным данным (так считает и контрольный расчёт кейса)
  const gaps: string[] = [];
  if (sec.NO_SIGNAL > 0)
    gaps.push(`нет связи ${Math.round(sec.NO_SIGNAL / 60)} мин (данные за ${pct0(covered / planned)} смены)`);
  if (scope === "observed_cycles_only") gaps.push("ОТК посчитал выпуск только по зарегистрированным циклам");
  if (scope === "cycles_only") gaps.push("нет сводки ОТК, брак неизвестен");
  const oeeDefined = gaps.length === 0;
  const oeeNote = oeeDefined
    ? null
    : `OEE смены не определён: ${gaps.join("; ")}. Справочно по покрытому времени — ${(oee * 100).toFixed(1).replace(".", ",")} %.`;

  const slow = s.cycles.filter((c) => c.durationS > s.idealCycleS * 1.05);
  const slowLoss = slow.reduce((a, c) => a + c.durationS - s.idealCycleS, 0);

  const stops: Stop[] = s.states
    .filter((st) => st.state === "STOP")
    .map((st) => {
      const [message, note] = matchStop(st, s);
      return {
        record_id: st.recordId,
        start: toIso(st.start, s.tz),
        end: toIso(st.end, s.tz),
        minutes: round(clip(st, s) / 60, 2),
        message,
        note,
      };
    });

  const span = (s.end - s.start) / 1000;
  const timeline = s.states.map((st) => ({
    record_id: st.recordId,
    state: st.state,
    start: toIso(st.start, s.tz),
    end: toIso(st.end, s.tz),
    left: round(((st.start - s.start) / 1000 / span) * 100, 3),
    width: round(((st.end - st.start) / 1000 / span) * 100, 3),
  }));

  return {
    key: shiftKey(s),
    machine_id: s.machineId,
    shift_id: s.shiftId,
    product: s.product,
    start: toIso(s.start, s.tz),
    end: toIso(s.end, s.tz),
    source: s.source,
    planned_min: planned / 60,
    run_min: run / 60,
    stop_min: sec.STOP / 60,
    no_signal_min: sec.NO_SIGNAL / 60,
    break_min: sec.BREAK / 60,
    data_coverage: planned ? covered / planned : 0,
    produced,
    rejected,
    good,
    quality_scope: scope,
    target_good: s.targetGood,
    shortfall: Math.max(0, s.targetGood - good),
    theoretical_max: Math.floor(planned / perItem),
    ideal_min: ideal / 60,
    availability,
    performance,
    quality,
    oee,
    oee_defined: oeeDefined,
    oee_note: oeeNote,
    cycles_count: s.cycles.length,
    cycles_produced: cycProd,
    slow_cycles: slow.length,
    slow_loss_min: round(slowLoss / 60, 1),
    warnings,
    stops,
    timeline,
    hourly: hourly(s),
    slow_series: slowSeries(s),
  };
}

/**
 * Почасовой разрез смены, как сменный лист у мастера: минуты работы, остановок и перерыва,
 * выпуск по циклам и почасовая норма (план годных, разложенный на плановые минуты).
 * Часы считаются по местному времени смены, а не по часовому поясу сервера.
 */
export function hourly(s: Shift): HourRow[] {
  const plannedMin = s.plannedSeconds / 60 || 1;
  const offset = s.tz * 60_000;
  const out: HourRow[] = [];
  // начало первого часа: местное время смены, округлённое вниз до часа
  let t = Math.floor((s.start + offset) / HOUR) * HOUR - offset;
  while (t < s.end) {
    const t1 = t + HOUR;
    const a0 = Math.max(t, s.start);
    const a1 = Math.min(t1, s.end);
    const mins: Record<string, number> = { RUN: 0, STOP: 0, BREAK: 0, NO_SIGNAL: 0 };
    for (const st of s.states) mins[st.state] = (mins[st.state] ?? 0) + overlap(st.start, st.end, a0, a1) / 60;
    const cyc = s.cycles.filter((c) => a0 < c.end && c.end <= a1);
    const planMin = Math.max(0, (a1 - a0) / 60_000 - mins.BREAK);
    out.push({
      hour: toIso(t, s.tz),
      start: toIso(a0, s.tz),
      end: toIso(a1, s.tz),
      run_min: round(mins.RUN, 1),
      stop_min: round(mins.STOP, 1),
      break_min: round(mins.BREAK, 1),
      no_signal_min: round(mins.NO_SIGNAL, 1),
      produced: cyc.reduce((a, c) => a + c.produced, 0),
      slow_cycles: cyc.filter((c) => c.durationS > s.idealCycleS * 1.05).length,
      target: roundHalfEven((s.targetGood * planMin) / plannedMin),
    });
    t = t1;
  }
  return out;
}

/**
 * Серии подряд идущих медленных циклов (не короче SLOW_MIN_CYCLES).
 * Единичные медленные циклы — шум, мастера по ним не тревожим.
 */
export function slowSeries(s: Shift): SlowSeries[] {
  const out: SlowSeries[] = [];
  const perItem = s.idealCycleS / s.activeCavities;
  let run: Shift["cycles"] = [];
  const flush = () => {
    if (run.length >= SLOW_MIN_CYCLES) {
      const d = run.map((c) => c.durationS).sort((a, b) => a - b);
      const median = d[Math.floor(d.length / 2)];
      const lostS = run.reduce((a, c) => a + c.durationS - s.idealCycleS, 0);
      out.push({
        start: toIso(run[0].end - run[0].durationS * 1000, s.tz),
        end: toIso(run[run.length - 1].end, s.tz),
        cycles: run.length,
        cycle_s: median,
        ideal_cycle_s: s.idealCycleS,
        speed_pct: Math.round((s.idealCycleS / median) * 100),
        lost_min: round(lostS / 60, 1),
        lost_units: Math.round(lostS / perItem),
      });
    }
    run = [];
  };
  for (const c of s.cycles) {
    if (c.durationS > s.idealCycleS * SLOW_FACTOR) run.push(c);
    else flush();
  }
  flush();
  return out;
}

/** stops — список с полем final_category; минуты суммируются по причинам. */
export function minutesByReason(stops: { final_category?: unknown; minutes: number }[]): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries([...CATEGORIES, "не определено"].map((c) => [c, 0]));
  for (const st of stops) {
    const cat = typeof st.final_category === "string" && st.final_category ? st.final_category : "не определено";
    out[cat in out ? cat : "иное"] += st.minutes;
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, round(v, 2)]));
}
