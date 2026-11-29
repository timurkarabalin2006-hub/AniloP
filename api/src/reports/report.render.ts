/**
 * Отчёт по смене: HTML для печати, Excel (exceljs) и PDF (Playwright, безголовый Chromium).
 *
 * PDF печатается из того же HTML. Если браузер не найден, PDF-эндпоинт отвечает понятной ошибкой,
 * а HTML-версию можно распечатать из браузера.
 */
import ExcelJS from "exceljs";
import type { Report } from "../contracts";
import { ACTIONS, losses } from "../domain/losses";

// ------------------------------------------------------------ форматирование
const pct = (x: number) => `${(x * 100).toFixed(1).replace(".", ",")} %`;
const num = (x: number, d = 0) =>
  x.toLocaleString("ru-RU", { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/ /g, " ");
const hm = (iso: string) => iso.slice(11, 16);
const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" };
/** Экранирование HTML; пустое значение — прочерк. */
const e = (s: unknown) =>
  s === null || s === undefined || s === "" ? "—" : String(s).replace(/[&<>"']/g, (c) => ESC[c]);

// ------------------------------------------------------------ HTML
export function renderHtml(r: Report, now = new Date()): string {
  const rows = r.stops
    .map((s) => {
      const flag = s.model?.conflict ? "противоречие" : "";
      return `<tr>
        <td class=num>${hm(s.start)}–${hm(s.end)}</td><td class=num>${num(s.minutes)}</td>
        <td>${e(s.message?.text)}</td><td>${e(s.note?.comment)}</td>
        <td><b>${e(s.final_category)}</b><div class=sub>${e(s.status)} ${flag}</div></td></tr>`;
    })
    .join("");
  const byReason = Object.entries(r.minutes_by_reason).sort((a, b) => b[1] - a[1]);
  const reasons = byReason
    .filter(([, v]) => v)
    .map(([k, v]) => `<tr><td>${e(k)}</td><td class=num>${num(v)}</td></tr>`)
    .join("");
  const lostRows = Object.entries(losses(r))
    .map(([k, v]) => `<tr><td>${e(k)}</td><td class=num>${num(v)}</td></tr>`)
    .join("");
  const [topReason, topMin] = byReason[0] ?? [null, 0];
  const action = topMin && topReason ? (ACTIONS[topReason] ?? "") : "";
  const warn = [...(r.oee_note ? [r.oee_note] : []), ...r.warnings].map((w) => `<li>${e(w)}</li>`).join("");
  const stamp = now
    .toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    .replace(",", "");

  return `<!doctype html><html lang=ru><head><meta charset=utf-8>
<title>Отчёт смены ${e(r.shift_id)} · ${e(r.machine_id)}</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  body { font-family: "Segoe UI", "DejaVu Sans", Arial, sans-serif; color: #1d1d1f; font-size: 11pt; line-height: 1.45; }
  h1 { font-size: 20pt; margin: 0 0 2pt; letter-spacing: -.01em; }
  h2 { font-size: 12.5pt; margin: 18pt 0 6pt; }
  .meta { color: #6e6e73; margin-bottom: 14pt; }
  .kpi { display: flex; gap: 8pt; margin: 10pt 0; }
  .kpi div { flex: 1; background: #f5f5f7; border-radius: 10pt; padding: 8pt 10pt; }
  .kpi b { display: block; font-size: 16pt; }
  .kpi span { color: #6e6e73; font-size: 9pt; }
  table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
  th { text-align: left; color: #6e6e73; font-weight: 600; border-bottom: 1px solid #d2d2d7; padding: 4pt 6pt; }
  td { border-bottom: 1px solid #ececf0; padding: 5pt 6pt; vertical-align: top; }
  .num { text-align: right; white-space: nowrap; }
  .sub { color: #6e6e73; font-size: 8.5pt; }
  .two { display: flex; gap: 16pt; } .two > div { flex: 1; }
  .note { background: #f5f5f7; border-radius: 10pt; padding: 8pt 10pt; }
  footer { margin-top: 18pt; color: #86868b; font-size: 8.5pt; }
</style></head><body>
<h1>Смена ${e(r.shift_id)} · ${e(r.machine_id)}</h1>
<div class=meta>${e(r.product)} · ${hm(r.start)}–${hm(r.end)}, ${r.start.slice(0, 10)} · плановое время ${num(r.planned_min)} мин</div>
<div class=kpi>
  <div><b>${r.oee_defined ? pct(r.oee) : "не определён"}</b><span>OEE</span></div>
  <div><b>${pct(r.availability)}</b><span>Доступность</span></div>
  <div><b>${pct(r.performance)}</b><span>Производительность</span></div>
  <div><b>${pct(r.quality)}</b><span>Качество</span></div>
</div>
<div class=kpi>
  <div><b>${num(r.target_good)}</b><span>План годных, шт</span></div>
  <div><b>${num(r.good)}</b><span>Факт годных, шт</span></div>
  <div><b>${num(r.shortfall)}</b><span>Недовыпуск, шт</span></div>
  <div><b>${num(r.rejected)}</b><span>Брак, шт</span></div>
  <div><b>${num(r.theoretical_max)}</b><span>Максимум, шт</span></div>
</div>
<h2>Остановки · ${num(r.stop_min)} мин</h2>
<table><tr><th>Время</th><th class=num>Мин</th><th>Сообщение станка</th><th>Заметка мастера</th><th>Причина</th></tr>
${rows || "<tr><td colspan=5>Остановок нет</td></tr>"}</table>
<div class=two>
  <div><h2>Простой по причинам, мин</h2><table>${reasons || "<tr><td>—</td></tr>"}</table></div>
  <div><h2>Потери выпуска, шт</h2><table>${lostRows}</table></div>
</div>
${action ? `<h2>Что сделать</h2><div class=note>${e(action)}</div>` : ""}
${warn ? `<h2>Замечания к данным</h2><ul>${warn}</ul>` : ""}
<footer>AniloP · сформировано ${stamp}</footer>
</body></html>`;
}

// ------------------------------------------------------------ PDF
export class PdfUnavailableError extends Error {}

/**
 * PDF из HTML-отчёта. Браузер: CHROMIUM_PATH из окружения (в Docker — системный Chromium),
 * иначе установленные Edge или Chrome.
 */
export async function renderPdf(r: Report): Promise<Buffer> {
  let chromium: typeof import("playwright-core").chromium;
  try {
    ({ chromium } = await import("playwright-core"));
  } catch {
    throw new PdfUnavailableError("Для PDF нужен пакет playwright-core (npm install).");
  }
  const attempts = process.env.CHROMIUM_PATH
    ? [{ executablePath: process.env.CHROMIUM_PATH }]
    : [{ channel: "msedge" }, { channel: "chrome" }];
  let lastError: unknown;
  for (const opts of attempts) {
    try {
      const browser = await chromium.launch({ ...opts, args: ["--no-sandbox"] });
      try {
        const page = await browser.newPage();
        await page.setContent(renderHtml(r), { waitUntil: "load" });
        return await page.pdf({ format: "A4", printBackground: true });
      } finally {
        await browser.close();
      }
    } catch (err) {
      lastError = err;
    }
  }
  throw new PdfUnavailableError(
    `PDF не сформирован: браузер не найден (${(lastError as Error)?.message?.split("\n")[0] ?? "нет Chromium"}). ` +
      "Укажите CHROMIUM_PATH или откройте HTML-отчёт и распечатайте его из браузера.",
  );
}

// ------------------------------------------------------------ Excel
export async function renderXlsx(r: Report): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const head = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF5F5F7" } } as const;

  // лист 1: итог смены
  const ws = wb.addWorksheet("Итог смены");
  const rows: [string, string | number][] = [
    ["Станок", r.machine_id],
    ["Смена", r.shift_id],
    ["Изделие", r.product],
    ["Начало", r.start],
    ["Конец", r.end],
    ["Плановое время, мин", r.planned_min],
    ["Работа, мин", r.run_min],
    ["Остановки, мин", r.stop_min],
    ["Нет сигнала, мин", r.no_signal_min],
    ["OEE", r.oee_defined ? r.oee : "не определён"],
    ["Доступность", r.availability],
    ["Производительность", r.performance],
    ["Качество", r.quality],
    ["План годных, шт", r.target_good],
    ["Выпуск, шт", r.produced],
    ["Годных, шт", r.good],
    ["Брак, шт", r.rejected],
    ["Недовыпуск, шт", r.shortfall],
    ["Теоретический максимум, шт", r.theoretical_max],
  ];
  const percent = new Set(["OEE", "Доступность", "Производительность", "Качество"]);
  for (const [k, v] of rows) {
    const row = ws.addRow([k, v]);
    row.getCell(1).font = { bold: true };
    if (percent.has(k) && typeof v === "number") row.getCell(2).numFmt = "0.00%";
  }
  if (r.oee_note) ws.addRow(["Почему OEE не определён", r.oee_note]).getCell(1).font = { bold: true };
  ws.getColumn(1).width = 30;
  ws.getColumn(2).width = 28;

  // лист 2: остановки
  const ws2 = wb.addWorksheet("Остановки");
  ws2.addRow([
    "Начало",
    "Конец",
    "Минуты",
    "Сообщение станка",
    "Заметка мастера",
    "Причина (модель)",
    "Уверенность",
    "Противоречие",
    "Итоговая причина",
    "Статус",
    "Объяснение",
  ]);
  for (const s of r.stops) {
    ws2.addRow([
      hm(s.start),
      hm(s.end),
      s.minutes,
      s.message?.text ?? null,
      s.note?.comment ?? null,
      s.model?.category ?? null,
      s.model?.confidence ?? null,
      s.model?.conflict ? "да" : "нет",
      s.final_category,
      s.status,
      s.model?.explanation ?? null,
    ]);
  }
  ws2.getRow(1).eachCell((c) => {
    c.font = { bold: true };
    c.fill = head;
  });
  [8, 8, 8, 34, 34, 16, 12, 12, 16, 22, 50].forEach((w, i) => (ws2.getColumn(i + 1).width = w));
  ws2.eachRow((row, n) => {
    if (n > 1) row.eachCell((c) => (c.alignment = { wrapText: true, vertical: "top" }));
  });

  // лист 3: простой по причинам и потери выпуска
  const ws3 = wb.addWorksheet("По причинам");
  ws3.addRow(["Причина", "Минуты"]);
  for (const [k, v] of Object.entries(r.minutes_by_reason)) ws3.addRow([k, v]);
  ws3.addRow([]);
  ws3.addRow(["Потери выпуска", "Штук"]);
  for (const [k, v] of Object.entries(losses(r))) ws3.addRow([k, v]);
  ws3.getRow(1).eachCell((c) => {
    c.font = { bold: true };
    c.fill = head;
  });
  ws3.getColumn(1).width = 22;

  return Buffer.from(await wb.xlsx.writeBuffer());
}
