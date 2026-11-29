// Время кейса: ISO 8601 с явным смещением (2026-11-01T09:40:00+05:00).
// Date теряет смещение, поэтому храним его отдельно и форматируем обратно в местное время.

const OFFSET = /([+-])(\d{2}):?(\d{2})$|Z$/;

export function parseIso(s: string): { ms: number; tz: number } {
  const v = s.trim();
  const ms = Date.parse(v);
  if (Number.isNaN(ms)) throw new Error(`Неверное время: ${s}`);
  const m = v.match(OFFSET);
  const tz = m && m[1] ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  return { ms, tz };
}

export const ms = (s: string) => parseIso(s).ms;

const pad = (n: number, w = 2) => String(Math.trunc(Math.abs(n))).padStart(w, "0");

/** Форматирует момент как ISO в местном времени со смещением tz (как Python datetime.isoformat). */
export function toIso(msValue: number, tz: number): string {
  const d = new Date(msValue + tz * 60_000);
  const base =
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  const sign = tz < 0 ? "-" : "+";
  return `${base}${sign}${pad(tz / 60)}:${pad(tz % 60)}`;
}
