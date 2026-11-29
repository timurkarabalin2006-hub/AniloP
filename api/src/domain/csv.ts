// Разбор CSV кейса KDR: UTF-8 с BOM, запятая, время ISO с +05:00, интервалы [start, end).
// Таблицы соединяются по (machine_id, shift_id).
import { parse } from "csv-parse/sync";
import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import { parseIso, ms } from "./time";
import { Shift, shiftKey } from "./types";

export const TABLES = ["shifts", "planned_breaks", "states", "messages", "notes", "quality", "cycles"] as const;
export type Table = (typeof TABLES)[number];
type Row = Record<string, string>;

export function parseCsv(content: string | Buffer): Row[] {
  return parse(content, {
    bom: true,
    columns: (h: string[]) => h.map((x) => x.trim()),
    skip_empty_lines: true,
    trim: true,
  });
}

const num = (v: string) => Number(v);

/** Собирает смены из набора таблиц (имя таблицы → строки). */
export function buildShifts(rows: Partial<Record<Table, Row[]>>, source: string): Map<string, Shift> {
  const shifts = new Map<string, Shift>();
  for (const r of rows.shifts ?? []) {
    const start = parseIso(r.start);
    const s: Shift = {
      machineId: r.machine_id,
      shiftId: r.shift_id,
      product: r.product,
      start: start.ms,
      end: ms(r.end),
      tz: start.tz,
      plannedSeconds: Math.trunc(num(r.planned_seconds)),
      idealCycleS: num(r.ideal_cycle_s),
      activeCavities: Math.trunc(num(r.active_cavities)),
      targetGood: Math.trunc(num(r.target_good)),
      breaks: [],
      states: [],
      messages: [],
      notes: [],
      cycles: [],
      qualityScope: null,
      produced: null,
      rejected: null,
      source,
    };
    shifts.set(shiftKey(s), s);
  }
  const get = (r: Row) => shifts.get(`${r.machine_id}/${r.shift_id}`);

  for (const r of rows.planned_breaks ?? []) get(r)?.breaks.push([ms(r.start), ms(r.end)]);
  for (const r of rows.states ?? [])
    get(r)?.states.push({ recordId: r.record_id, start: ms(r.start), end: ms(r.end), state: r.state.toUpperCase() });
  for (const r of rows.messages ?? [])
    get(r)?.messages.push({ recordId: r.record_id, time: ms(r.time), text: r.message });
  for (const r of rows.notes ?? [])
    get(r)?.notes.push({ recordId: r.record_id, start: ms(r.start), end: ms(r.end), comment: r.comment });
  for (const r of rows.quality ?? []) {
    const s = get(r);
    if (!s) continue;
    s.qualityScope = r.scope || "whole_shift";
    s.produced = Math.trunc(num(r.produced));
    s.rejected = Math.trunc(num(r.rejected));
  }
  for (const r of rows.cycles ?? [])
    get(r)?.cycles.push({
      cycleNo: Math.trunc(num(r.cycle_no)),
      end: ms(r.end),
      durationS: num(r.duration_s),
      produced: Math.trunc(num(r.produced)),
    });

  for (const s of shifts.values()) {
    s.states.sort((a, b) => a.start - b.start);
    s.messages.sort((a, b) => a.time - b.time);
    s.notes.sort((a, b) => a.start - b.start);
    s.cycles.sort((a, b) => a.cycleNo - b.cycleNo);
  }
  return shifts;
}

/** Читает папку с shifts.csv, states.csv, … */
export function loadFolder(folder: string, source = ""): Map<string, Shift> {
  const rows: Partial<Record<Table, Row[]>> = {};
  for (const t of TABLES) {
    const p = join(folder, `${t}.csv`);
    if (existsSync(p)) rows[t] = parseCsv(readFileSync(p));
  }
  return buildShifts(rows, source);
}

/** Ищет все папки с shifts.csv (basic/S01, advanced, …); при совпадении ключей побеждает последняя. */
export function loadAll(root: string, skip: string[] = ["uploads"]): Map<string, Shift> {
  const result = new Map<string, Shift>();
  const walk = (dir: string) => {
    const entries = readdirSync(dir).sort();
    if (entries.includes("shifts.csv")) {
      const source = relative(root, dir).replace(/\\/g, "/");
      for (const [k, s] of loadFolder(dir, source)) result.set(k, s);
    }
    for (const e of entries) {
      const p = join(dir, e);
      if (!skip.includes(e) && statSync(p).isDirectory()) walk(p);
    }
  };
  if (existsSync(root)) walk(root);
  return result;
}
