/**
 * Сборка «живой» смены из потока событий эмулятора / станка.
 *
 * На каждый запрос состояние смены восстанавливается из событий и считается тем же compute(),
 * что и для загруженных CSV, — одна логика расчёта для истории и для онлайна.
 */
import { ms, parseIso } from "./time";
import { Shift, State } from "./types";

export interface LiveEvt {
  type: string;
  time: string;
  [k: string]: any;
}

/**
 * @param clock текущее время для подключённого станка (ESP32): пока станок стоит, событий нет,
 *              но время идёт. Для эмулятора не передаётся — «сейчас» = время последнего события.
 */
export function buildShift(
  events: LiveEvt[],
  clock?: number,
): { shift: Shift | null; now: number | null; finished: boolean } {
  let shift: Shift | null = null;
  let now: number | null = null;
  const open = new Map<string, State>();
  let finished = false;

  for (const ev of events) {
    const t = ms(ev.time);
    now = now === null || t > now ? t : now;
    if (ev.type === "shift_start") {
      const start = parseIso(ev.start);
      shift = {
        machineId: ev.machine_id,
        shiftId: ev.shift_id,
        product: ev.product,
        start: start.ms,
        end: ms(ev.end),
        tz: start.tz,
        plannedSeconds: Math.trunc(ev.planned_seconds),
        idealCycleS: Number(ev.ideal_cycle_s),
        activeCavities: Math.trunc(ev.active_cavities),
        targetGood: Math.trunc(ev.target_good),
        breaks: (ev.breaks ?? []).map(([a, b]: [string, string]) => [ms(a), ms(b)]),
        states: [],
        messages: [],
        notes: [],
        cycles: [],
        qualityScope: null,
        produced: null,
        rejected: null,
        source: "live",
        processNorms: ev.process_norms ?? undefined,
      };
      continue;
    }
    if (!shift) continue;
    switch (ev.type) {
      case "state_start": {
        const st: State = { recordId: ev.record_id, start: t, end: t, state: ev.state };
        open.set(ev.record_id, st);
        shift.states.push(st);
        break;
      }
      case "state_end": {
        const st = open.get(ev.record_id);
        if (st) {
          st.end = t;
          open.delete(ev.record_id);
        }
        break;
      }
      case "cycle":
        shift.cycles.push({
          cycleNo: Math.trunc(ev.cycle_no),
          end: t,
          durationS: Number(ev.duration_s),
          produced: Math.trunc(ev.produced),
          ...(ev.rejected !== undefined ? { rejected: Math.trunc(ev.rejected) } : {}),
          ...(ev.params ? { params: ev.params } : {}),
        });
        break;
      case "message":
        shift.messages.push({ recordId: ev.record_id, time: t, text: ev.text });
        break;
      case "note":
        shift.notes.push({ recordId: ev.record_id, start: ms(ev.start), end: ms(ev.end), comment: ev.comment });
        break;
      case "quality":
        shift.qualityScope = ev.scope ?? "whole_shift";
        shift.produced = Math.trunc(ev.produced);
        shift.rejected = Math.trunc(ev.rejected);
        break;
      case "shift_end":
        finished = true;
        break;
    }
  }
  if (!shift || now === null) return { shift: null, now: null, finished: false };
  if (clock !== undefined && !finished && clock > now) now = clock;

  // незакрытые состояния тянутся до текущего момента
  for (const st of open.values()) st.end = now;

  if (!finished) {
    // плановое время «на сейчас» = прошедшее время смены минус прошедшая часть перерывов
    const elapsed = (Math.min(now, shift.end) - shift.start) / 1000;
    const brk = shift.breaks
      .filter(([b0]) => b0 < now!)
      .reduce((a, [b0, b1]) => a + Math.max(0, (Math.min(b1, now!) - b0) / 1000), 0);
    shift.plannedSeconds = Math.max(1, Math.trunc(elapsed - brk));
    shift.end = Math.max(now, shift.start);
  }
  return { shift, now, finished };
}
