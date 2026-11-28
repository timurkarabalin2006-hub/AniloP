const MONTHS = [
  "января", "февраля", "марта", "апреля", "мая", "июня",
  "июля", "августа", "сентября", "октября", "ноября", "декабря",
];

export function nf(value: number, digits = 1): string {
  return Number(value).toLocaleString("ru-RU", { maximumFractionDigits: digits });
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

export function reasonColor(category: string): string {
  switch (category) {
    case "поломка":
      return "#FF375F";
    case "переналадка":
      return "#FF9F0A";
    case "ожидание сырья":
      return "#0071E3";
    case "иное":
      return "#8E8E93";
    default:
      return "#636366";
  }
}
