"""Отчёт по смене: HTML для печати, PDF (Playwright) и Excel (openpyxl).

PDF печатается из того же HTML безголовым Chromium. Если Playwright или Chromium не установлен,
эндпоинт PDF возвращает понятную ошибку, а HTML-версию можно распечатать из браузера.
"""
from __future__ import annotations

import html
import io
from datetime import datetime

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from .assistant import ACTIONS, losses


def _pct(x: float) -> str:
    return f"{x * 100:.1f}".replace(".", ",") + " %"


def _n(x: float, d: int = 0) -> str:
    return f"{x:,.{d}f}".replace(",", " ").replace(".", ",")


def _hm(iso: str) -> str:
    return iso[11:16]


def _e(s) -> str:
    return html.escape(str(s)) if s not in (None, "") else "—"


# ------------------------------------------------------------------ HTML
def render_html(r: dict) -> str:
    rows = []
    for s in r["stops"]:
        m = s.get("model") or {}
        flag = "противоречие" if m.get("conflict") else ""
        rows.append(f"""<tr>
          <td class=num>{_hm(s["start"])}–{_hm(s["end"])}</td><td class=num>{_n(s['minutes'])}</td>
          <td>{_e((s.get('message') or {}).get('text'))}</td><td>{_e((s.get('note') or {}).get('comment'))}</td>
          <td><b>{_e(s['final_category'])}</b><div class=sub>{_e(s['status'])} {flag}</div></td></tr>""")
    reasons = "".join(f"<tr><td>{_e(k)}</td><td class=num>{_n(v)}</td></tr>"
                      for k, v in sorted(r["minutes_by_reason"].items(), key=lambda kv: -kv[1]) if v)
    lost = losses(r)
    lost_rows = "".join(f"<tr><td>{_e(k)}</td><td class=num>{_n(v)}</td></tr>" for k, v in lost.items())
    top = max(r["minutes_by_reason"].items(), key=lambda kv: kv[1], default=(None, 0))
    action = ACTIONS.get(top[0], "") if top[1] else ""
    warn = "".join(f"<li>{_e(w)}</li>" for w in r["warnings"])
    return f"""<!doctype html><html lang=ru><head><meta charset=utf-8>
<title>Отчёт смены {_e(r['shift_id'])} · {_e(r['machine_id'])}</title>
<style>
 @page {{ size: A4; margin: 16mm 14mm; }}
 body {{ font-family: "Segoe UI", "DejaVu Sans", Arial, sans-serif; color:#1d1d1f; font-size:11pt; line-height:1.45; }}
 h1 {{ font-size:20pt; margin:0 0 2pt; letter-spacing:-.01em; }}
 h2 {{ font-size:12.5pt; margin:18pt 0 6pt; }}
 .meta {{ color:#6e6e73; margin-bottom:14pt; }}
 .kpi {{ display:flex; gap:8pt; margin:10pt 0; }}
 .kpi div {{ flex:1; background:#f5f5f7; border-radius:10pt; padding:8pt 10pt; }}
 .kpi b {{ display:block; font-size:16pt; }}
 .kpi span {{ color:#6e6e73; font-size:9pt; }}
 table {{ width:100%; border-collapse:collapse; font-size:9.5pt; }}
 th {{ text-align:left; color:#6e6e73; font-weight:600; border-bottom:1px solid #d2d2d7; padding:4pt 6pt; }}
 td {{ border-bottom:1px solid #ececf0; padding:5pt 6pt; vertical-align:top; }}
 .num {{ text-align:right; white-space:nowrap; }}
 .sub {{ color:#6e6e73; font-size:8.5pt; }}
 .two {{ display:flex; gap:16pt; }} .two > div {{ flex:1; }}
 .note {{ background:#f5f5f7; border-radius:10pt; padding:8pt 10pt; }}
 footer {{ margin-top:18pt; color:#86868b; font-size:8.5pt; }}
</style></head><body>
<h1>Смена {_e(r['shift_id'])} · {_e(r['machine_id'])}</h1>
<div class=meta>{_e(r['product'])} · {_hm(r['start'])}–{_hm(r['end'])}, {r['start'][:10]} · плановое время {_n(r['planned_min'])} мин</div>
<div class=kpi>
 <div><b>{_pct(r['oee'])}</b><span>OEE</span></div>
 <div><b>{_pct(r['availability'])}</b><span>Доступность</span></div>
 <div><b>{_pct(r['performance'])}</b><span>Производительность</span></div>
 <div><b>{_pct(r['quality'])}</b><span>Качество</span></div>
</div>
<div class=kpi>
 <div><b>{_n(r['target_good'])}</b><span>План годных, шт</span></div>
 <div><b>{_n(r['good'])}</b><span>Факт годных, шт</span></div>
 <div><b>{_n(r['shortfall'])}</b><span>Недовыпуск, шт</span></div>
 <div><b>{_n(r['rejected'])}</b><span>Брак, шт</span></div>
 <div><b>{_n(r['theoretical_max'])}</b><span>Максимум, шт</span></div>
</div>
<h2>Остановки · {_n(r['stop_min'])} мин</h2>
<table><tr><th>Время</th><th class=num>Мин</th><th>Сообщение станка</th><th>Заметка мастера</th><th>Причина</th></tr>
{''.join(rows) or '<tr><td colspan=5>Остановок нет</td></tr>'}</table>
<div class=two>
 <div><h2>Простой по причинам, мин</h2><table>{reasons or '<tr><td>—</td></tr>'}</table></div>
 <div><h2>Потери выпуска, шт</h2><table>{lost_rows}</table></div>
</div>
{f'<h2>Что сделать</h2><div class=note>{_e(action)}</div>' if action else ''}
{f'<h2>Замечания к данным</h2><ul>{warn}</ul>' if warn else ''}
<footer>AniloP · сформировано {datetime.now().strftime('%d.%m.%Y %H:%M')}</footer>
</body></html>"""


# ------------------------------------------------------------------ PDF
class PdfUnavailable(RuntimeError):
    pass


def render_pdf(r: dict) -> bytes:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as e:
        raise PdfUnavailable("Для PDF установите Playwright: pip install playwright && "
                             "python -m playwright install chromium") from e
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(args=["--no-sandbox"])
            page = browser.new_page()
            page.set_content(render_html(r), wait_until="load")
            pdf = page.pdf(format="A4", print_background=True)
            browser.close()
            return pdf
    except Exception as e:  # Chromium не скачан или не запускается
        raise PdfUnavailable(f"PDF не сформирован: {e}. Выполните: python -m playwright install chromium") from e


# ------------------------------------------------------------------ Excel
def render_xlsx(r: dict) -> bytes:
    wb = Workbook()
    bold = Font(bold=True)
    head = PatternFill("solid", fgColor="F5F5F7")

    ws = wb.active
    ws.title = "Итог смены"
    rows = [
        ("Станок", r["machine_id"]), ("Смена", r["shift_id"]), ("Изделие", r["product"]),
        ("Начало", r["start"]), ("Конец", r["end"]),
        ("Плановое время, мин", r["planned_min"]), ("Работа, мин", r["run_min"]),
        ("Остановки, мин", r["stop_min"]), ("Нет сигнала, мин", r["no_signal_min"]),
        ("OEE", r["oee"]), ("Доступность", r["availability"]),
        ("Производительность", r["performance"]), ("Качество", r["quality"]),
        ("План годных, шт", r["target_good"]), ("Выпуск, шт", r["produced"]),
        ("Годных, шт", r["good"]), ("Брак, шт", r["rejected"]),
        ("Недовыпуск, шт", r["shortfall"]), ("Теоретический максимум, шт", r["theoretical_max"]),
    ]
    for i, (k, v) in enumerate(rows, 1):
        ws.cell(i, 1, k).font = bold
        c = ws.cell(i, 2, v)
        if k in ("OEE", "Доступность", "Производительность", "Качество"):
            c.number_format = "0.00%"
    ws.column_dimensions["A"].width = 30
    ws.column_dimensions["B"].width = 28

    ws2 = wb.create_sheet("Остановки")
    cols = ["Начало", "Конец", "Минуты", "Сообщение станка", "Заметка мастера",
            "Причина (модель)", "Уверенность", "Противоречие", "Итоговая причина", "Статус", "Объяснение"]
    ws2.append(cols)
    for s in r["stops"]:
        m = s.get("model") or {}
        ws2.append([_hm(s["start"]), _hm(s["end"]), s["minutes"],
                    (s.get("message") or {}).get("text"), (s.get("note") or {}).get("comment"),
                    m.get("category"), m.get("confidence"), "да" if m.get("conflict") else "нет",
                    s["final_category"], s["status"], m.get("explanation")])
    for c in ws2[1]:
        c.font, c.fill = bold, head
    for i, w in enumerate([8, 8, 8, 34, 34, 16, 12, 12, 16, 22, 50], 1):
        ws2.column_dimensions[get_column_letter(i)].width = w
    for row in ws2.iter_rows(min_row=2):
        for c in row:
            c.alignment = Alignment(wrap_text=True, vertical="top")

    ws3 = wb.create_sheet("По причинам")
    ws3.append(["Причина", "Минуты"])
    for k, v in r["minutes_by_reason"].items():
        ws3.append([k, v])
    ws3.append([])
    ws3.append(["Потери выпуска", "Штук"])
    for k, v in losses(r).items():
        ws3.append([k, v])
    for c in ws3[1]:
        c.font, c.fill = bold, head
    ws3.column_dimensions["A"].width = 22

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
