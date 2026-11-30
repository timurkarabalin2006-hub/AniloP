// Контрольный пример кейса (смена S01, ТПА-01) и сверка с остальными сменами. Запуск: npm test
import { join } from "path";
import { loadAll } from "../src/domain/csv";
import { buildShift, LiveEvt } from "../src/domain/live";
import { compute, minutesByReason } from "../src/domain/oee";
import { toIso } from "../src/domain/time";
import { Shift } from "../src/domain/types";
import { liveProcess } from "../src/live/live.controller";
import { numericParams } from "../src/mqtt/mqtt.bridge";

const SHIFTS = loadAll(join(__dirname, "..", "..", "data", "kdr"));
const S01 = SHIFTS.get("TPA-01/S01")!;
const r4 = (x: number) => Math.round(x * 10_000) / 10_000;

describe("S01 — контрольные значения кейса", () => {
  const r = compute(S01);

  test("OEE и составляющие", () => {
    expect(r4(r.availability)).toBe(0.8889); // 400 / 450
    expect(r4(r.performance)).toBe(0.9); // 21600 / 24000
    expect(r4(r.quality)).toBe(0.95); // 1368 / 1440
    expect(r4(r.oee)).toBe(0.76);
  });

  test("план, факт, недовыпуск, исходные величины", () => {
    expect([r.target_good, r.produced, r.good, r.rejected, r.shortfall]).toEqual([1500, 1440, 1368, 72, 132]);
    expect(r.theoretical_max).toBe(1800);
    expect([r.planned_min, r.stop_min, r.run_min, r.ideal_min]).toEqual([450, 50, 400, 360]);
  });

  test("остановка 09:40 — 30 мин, сообщение и заметка сопоставлены", () => {
    const st = r.stops.find((s) => s.start.slice(11, 16) === "09:40")!;
    expect(st.minutes).toBe(30);
    expect(st.start).toBe("2026-11-01T09:40:00+05:00"); // местное время сохраняется
    expect(st.message?.record_id).toBe("S01-A0");
    expect(st.note?.record_id).toBe("S01-N0");
  });

  test("смена категории переносит минуты, простой 50 мин и OEE 76 % не меняются", () => {
    const stops = r.stops.map((s) => ({
      ...s,
      final_category: s.record_id === "S01-D0" ? "поломка" : "ожидание сырья",
    }));
    expect(minutesByReason(stops)).toMatchObject({ поломка: 30, "ожидание сырья": 20 });
    stops[0].final_category = "иное";
    const after = minutesByReason(stops);
    expect(after).toMatchObject({ поломка: 0, иное: 30, "ожидание сырья": 20 });
    expect(Object.values(after).reduce((a, b) => a + b, 0)).toBe(50);
    expect(r4(compute(S01).oee)).toBe(0.76);
  });
});

describe("замедления: серии медленных циклов", () => {
  test("S01: 4 серии по 60 циклов 40 с при норме 30 с", () => {
    const series = compute(S01).slow_series;
    expect(series).toHaveLength(4);
    expect(series[0]).toMatchObject({
      cycles: 60,
      cycle_s: 40,
      ideal_cycle_s: 30,
      speed_pct: 75,
      lost_min: 10,
      lost_units: 40,
    });
    expect(series[0].start.slice(11, 16)).toBe("08:43"); // первый медленный цикл: 08:43:50–08:44:30
    // все серии вместе — это и есть потеря производительности S01: 24 000 − 21 600 с = 40 мин
    expect(series.reduce((a, x) => a + x.lost_min, 0)).toBe(40);
  });

  test("единичные медленные циклы не считаются замедлением", () => {
    // S01 без серий: все циклы по норме, кроме одного выброса 40 с
    const cycles = S01.cycles.map((c) => ({ ...c, durationS: c.cycleNo === 10 ? 40 : 30 }));
    const r = compute({ ...S01, cycles });
    expect(r.slow_cycles).toBe(1);
    expect(r.slow_series).toHaveLength(0);
  });
});

describe("остальные смены", () => {
  test("S01: данные полные — OEE определён", () => {
    const r = compute(S01);
    expect(r.oee_defined).toBe(true);
    expect(r.oee_note).toBeNull();
  });

  test("S10: потеря связи и ОТК по циклам — OEE смены не определён, покрытие 78 %", () => {
    const r = compute([...SHIFTS.values()].find((s) => s.shiftId === "S10")!);
    expect(r.oee_defined).toBe(false);
    expect(r4(r.data_coverage)).toBe(0.7778);
    expect(r.oee_note).toContain("нет связи 100 мин");
    expect(r.oee_note).toContain("только по зарегистрированным циклам");
  });

  test("остальные смены S02–S09 с полными данными", () => {
    const defined = [...SHIFTS.values()].filter((s) => s.shiftId !== "S10").map((s) => compute(s).oee_defined);
    expect(defined.every(Boolean)).toBe(true);
  });

  test("загружены S01–S10, у S10 есть потеря связи", () => {
    expect(SHIFTS.size).toBe(10);
    const s10 = compute([...SHIFTS.values()].find((s) => s.shiftId === "S10")!);
    expect(s10.no_signal_min).toBe(100);
    expect(s10.warnings.some((w) => w.includes("Потеря связи"))).toBe(true);
  });
});

// События эмулятора в том же формате, что шлёт emulator/tpa_emulator.py
function emulatorEvents(s: Shift): LiveEvt[] {
  const iso = (x: number) => toIso(x, s.tz);
  const base = { machine_id: s.machineId, shift_id: s.shiftId };
  const ev: [number, number, LiveEvt][] = [
    [
      s.start,
      0,
      {
        ...base,
        type: "shift_start",
        time: "",
        product: s.product,
        start: iso(s.start),
        end: iso(s.end),
        planned_seconds: s.plannedSeconds,
        ideal_cycle_s: s.idealCycleS,
        active_cavities: s.activeCavities,
        target_good: s.targetGood,
        breaks: s.breaks.map(([a, b]) => [iso(a), iso(b)]),
      },
    ],
  ];
  for (const st of s.states) {
    ev.push([st.start, 2, { ...base, type: "state_start", time: "", record_id: st.recordId, state: st.state }]);
    ev.push([st.end, 1, { ...base, type: "state_end", time: "", record_id: st.recordId, state: st.state }]);
  }
  for (const c of s.cycles)
    ev.push([
      c.end,
      3,
      { ...base, type: "cycle", time: "", cycle_no: c.cycleNo, duration_s: c.durationS, produced: c.produced },
    ]);
  for (const m of s.messages)
    ev.push([m.time, 3, { ...base, type: "message", time: "", record_id: m.recordId, text: m.text }]);
  for (const n of s.notes)
    ev.push([
      n.end,
      4,
      {
        ...base,
        type: "note",
        time: "",
        record_id: n.recordId,
        start: iso(n.start),
        end: iso(n.end),
        comment: n.comment,
      },
    ]);
  ev.push([
    s.end,
    5,
    { ...base, type: "quality", time: "", scope: s.qualityScope, produced: s.produced, rejected: s.rejected },
  ]);
  ev.push([s.end, 6, { ...base, type: "shift_end", time: "" }]);
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return ev.map(([t, , e]) => ({ ...e, time: iso(t) }));
}

describe("онлайн-режим (эмулятор)", () => {
  const events = emulatorEvents(S01);

  test("после всей смены живой отчёт совпадает с отчётом по CSV", () => {
    const { shift, finished } = buildShift(events);
    expect(finished).toBe(true);
    const live = compute(shift!);
    expect(r4(live.oee)).toBe(0.76);
    expect(live.good).toBe(1368);
    expect(live.stops.map((s) => [s.start, s.minutes])).toEqual([
      ["2026-11-01T09:40:00+05:00", 30],
      ["2026-11-01T14:00:00+05:00", 20],
    ]);
  });

  test("в середине смены видна первая остановка, выпуск растёт", () => {
    const upTo = events.filter((e) => e.time <= "2026-11-01T10:00:00+05:00");
    const { shift, finished } = buildShift(upTo);
    const r = compute(shift!);
    expect(finished).toBe(false);
    expect(r.stops[0].start).toBe("2026-11-01T09:40:00+05:00");
    expect(r.cycles_produced).toBeGreaterThan(0);
    expect(r.cycles_produced).toBeLessThan(1440);
  });
});

describe("подключённый станок (ESP32): время идёт по часам", () => {
  const base = { machine_id: "TPA-01", shift_id: "ESP" };
  const events: LiveEvt[] = [
    {
      ...base,
      type: "shift_start",
      time: "2026-11-29T18:34:00+05:00",
      product: "Корпус",
      start: "2026-11-29T18:34:00+05:00",
      end: "2026-11-30T02:34:00+05:00",
      planned_seconds: 28800,
      ideal_cycle_s: 30,
      active_cavities: 2,
      target_good: 800,
      breaks: [],
    },
    { ...base, type: "state_start", time: "2026-11-29T18:34:00+05:00", record_id: "R1", state: "RUN" },
    { ...base, type: "state_end", time: "2026-11-29T18:39:10+05:00", record_id: "R1", state: "RUN" },
    { ...base, type: "state_start", time: "2026-11-29T18:39:10+05:00", record_id: "D2", state: "STOP" },
    { ...base, type: "message", time: "2026-11-29T18:39:10+05:00", record_id: "A3", text: "Цикл остановлен с панели" },
  ];

  test("без часов остановка нулевая и сообщение в неё не попадает", () => {
    const stop = compute(buildShift(events).shift!).stops[0];
    expect(stop.minutes).toBe(0);
  });

  test("с часами остановка длится до «сейчас» и видит сообщение станка", () => {
    const clock = Date.parse("2026-11-29T18:41:10+05:00");
    const stop = compute(buildShift(events, clock).shift!).stops[0];
    expect(stop.minutes).toBe(2);
    expect(stop.message?.text).toBe("Цикл остановлен с панели");
  });
});

describe("живой станок: брак по автоотбраковке и параметры процесса", () => {
  const base = { machine_id: "TPA-01", shift_id: "ESP" };
  const norms = { melt_c: 230, mold_c: 45, inj_bar: 1150, cushion_mm: 6 };
  const cycle = (n: number, rejected: number, inj: number): LiveEvt => ({
    ...base,
    type: "cycle",
    time: toIso(Date.parse("2026-11-29T18:34:00+05:00") + n * 30_000, 300),
    cycle_no: n,
    duration_s: 30,
    produced: 2,
    rejected,
    params: { melt_c: 230.2, mold_c: 45.1, inj_bar: inj, cushion_mm: 6.01 },
  });
  const events: LiveEvt[] = [
    {
      ...base,
      type: "shift_start",
      time: "2026-11-29T18:34:00+05:00",
      product: "Корпус",
      start: "2026-11-29T18:34:00+05:00",
      end: "2026-11-30T02:34:00+05:00",
      planned_seconds: 28800,
      ideal_cycle_s: 30,
      active_cavities: 2,
      target_good: 800,
      breaks: [],
      process_norms: norms,
    },
    { ...base, type: "state_start", time: "2026-11-29T18:34:00+05:00", record_id: "R1", state: "RUN" },
    ...Array.from({ length: 10 }, (_, i) => cycle(i + 1, i >= 8 ? 1 : 0, i >= 8 ? 1040 : 1150)),
  ];

  test("без сводки ОТК качество считается по браку контроллера", () => {
    const r = compute(buildShift(events).shift!);
    expect(r.produced).toBe(20);
    expect(r.rejected).toBe(2);
    expect(r4(r.quality)).toBe(0.9);
    expect(r.quality_scope).toBe("cycles_sensor");
    expect(r.oee_defined).toBe(true);
  });

  test("сводка ОТК важнее датчиков", () => {
    const withQc = [
      ...events,
      { ...base, type: "quality", time: "2026-11-29T18:40:00+05:00", produced: 20, rejected: 3 },
    ];
    const r = compute(buildShift(withQc).shift!);
    expect(r.rejected).toBe(3);
    expect(r.quality_scope).toBe("whole_shift");
  });

  test("онлайн-экран получает нормы и параметры последних циклов", () => {
    const p = liveProcess(buildShift(events).shift!)!;
    expect(p.norms).toEqual(norms);
    expect(p.recent).toHaveLength(10);
    expect(p.recent[9]).toMatchObject({ cycle_no: 10, rejected: 1, params: { inj_bar: 1040 } });
  });

  test("смена из CSV кейса параметров процесса не имеет", () => {
    expect(liveProcess(S01)).toBeUndefined();
    expect(compute(S01).quality_scope).toBe("whole_shift");
  });

  test("параметры из MQTT: только числа и допустимые ключи", () => {
    expect(numericParams({ melt_c: "230.5", inj_bar: 1150, "bad key": 1, hack: "x", flag: true, z: null })).toEqual({
      melt_c: 230.5,
      inj_bar: 1150,
    });
    expect(numericParams("строка")).toBeUndefined();
    expect(numericParams([1, 2])).toBeUndefined();
    expect(numericParams({})).toBeUndefined();
  });
});
