const MONTHS = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

export function nf(value: number, digits = 1): string {
  return Number(value).toLocaleString("ru-RU", { maximumFractionDigits: digits });
}

/** 0.7600 -> "76,0" (без знака процента) */
export function p1(value: number): string {
  return (value * 100).toLocaleString("ru-RU", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function pct(value: number, digits = 2): string {
  return `${nf(value * 100, digits)} %`;
}

export function hm(iso: string): string {
  return iso.slice(11, 16);
}

export function dayText(iso: string): string {
  const day = Number(iso.slice(8, 10));
  const month = MONTHS[Number(iso.slice(5, 7)) - 1] ?? "";
  return `${day} ${month}`;
}

export function minutes(n: number): string {
  return `${nf(n, 0)} мин`;
}

const REASON_VAR: Record<string, string> = {
  поломка: "--r-break",
  переналадка: "--r-setup",
  "ожидание сырья": "--r-material",
  иное: "--r-other",
};

/** CSS-цвет причины простоя. */
export function reasonColor(category: string): string {
  return `var(${REASON_VAR[category] ?? "--r-unknown"})`;
}

/** Реальный цвет из CSS-переменной (для ECharts, который не понимает var()). */
export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";
}

export function reasonHex(category: string): string {
  return cssVar(REASON_VAR[category] ?? "--r-unknown");
}
