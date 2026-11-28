"""Проверка контрольного примера кейса (смена S01, ТПА-01).

Запуск:  python -m pytest -q
"""
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.environ["DB_PATH"] = str(Path(tempfile.mkdtemp()) / "test.db")
os.environ.pop("ANTHROPIC_API_KEY", None)

from fastapi.testclient import TestClient  # noqa: E402

from backend.classifier import classify_local, get_model  # noqa: E402
from backend.data_loader import load_all  # noqa: E402
from backend.main import app  # noqa: E402
from backend.oee import compute  # noqa: E402
from emulator.tpa_emulator import build_events  # noqa: E402
from backend import live  # noqa: E402

SHIFTS = load_all(ROOT / "data" / "kdr")
S01 = next(s for s in SHIFTS.values() if s.shift_id == "S01")
MODEL = get_model(ROOT / "data" / "train_reasons.csv")
client = TestClient(app)


def test_s01_control_values():
    r = compute(S01)
    assert round(r.availability, 4) == 0.8889      # 400 / 450
    assert round(r.performance, 4) == 0.9000       # 21600 / 24000
    assert round(r.quality, 4) == 0.9500           # 1368 / 1440
    assert round(r.oee, 4) == 0.7600
    assert r.target_good == 1500 and r.good == 1368 and r.shortfall == 132
    assert r.theoretical_max == 1800
    assert r.stop_min == 50


def test_s01_0940_stop_is_30_min():
    r = compute(S01)
    st = next(s for s in r.stops if s.start[11:16] == "09:40")
    assert st.minutes == 30


def test_recategorize_moves_minutes_oee_unchanged():
    url = f"/api/shifts/{S01.machine_id}/{S01.shift_id}"
    before = client.get(url).json()
    st = next(s for s in before["stops"] if s["start"][11:16] == "09:40")
    old_cat = st["final_category"]
    new_cat = "переналадка" if old_cat != "переналадка" else "иное"
    after = client.post(f"{url}/stops/{st['record_id']}/decision",
                        json={"category": new_cat, "master": "тест"}).json()
    mb, ma = before["minutes_by_reason"], after["minutes_by_reason"]
    assert ma[new_cat] == mb[new_cat] + 30
    assert ma[old_cat] == mb[old_cat] - 30
    assert sum(ma.values()) == sum(mb.values()) == 50
    assert round(after["oee"], 4) == round(before["oee"], 4) == 0.76
    st2 = next(s for s in after["stops"] if s["record_id"] == st["record_id"])
    assert st2["status"] == "подтверждено мастером"
    # откат решения
    back = client.delete(f"{url}/stops/{st['record_id']}/decision").json()
    assert back["minutes_by_reason"] == mb


def test_bad_category_rejected():
    st = compute(S01).stops[0]
    r = client.post(f"/api/shifts/{S01.machine_id}/{S01.shift_id}/stops/{st.record_id}/decision",
                    json={"category": "что-то"})
    assert r.status_code == 400


def test_conflict_detected():
    out = classify_local("Сработала защита гидронасоса",
                         "В сменном журнале указано ожидание материала. Связь с аварией не подтверждена.", MODEL)
    assert out["conflict"] and out["needs_review"]


def test_agreement():
    out = classify_local("Сработала защита гидронасоса", "Течь гидравлики, вызывали ремонтника", MODEL)
    assert out["category"] == "поломка" and not out["conflict"]


def test_uninformative_needs_review():
    out = classify_local("Автоматический цикл прерван", "Вернулись к работе. Подробностей в журнале нет.", MODEL)
    assert out["needs_review"]


def test_emulator_replay_gives_same_oee():
    events = build_events(S01)
    assert events[0]["type"] == "shift_start" and events[-1]["type"] == "shift_end"
    times = [e["time"] for e in events]
    assert times == sorted(times)                    # события идут по порядку
    for i, e in enumerate(events, 1):
        e["id"] = i
    shift, _, finished = live.build_shift(events)
    assert finished
    r = compute(shift)
    assert round(r.oee, 4) == 0.76 and r.stop_min == 50


def test_live_api_accepts_events():
    events = build_events(S01)
    half = len(events) // 2
    client.post("/api/live/events?run_id=t1", json={"events": events[:half]})
    mid = client.get("/api/live/t1").json()
    assert mid["ready"] and not mid["finished"]
    client.post("/api/live/events?run_id=t1", json={"events": events[half:]})
    end = client.get("/api/live/t1").json()
    assert end["finished"] and round(end["report"]["oee"], 4) == 0.76


def test_health():
    assert client.get("/api/health").json() == {"ok": True}


def test_reports_excel_and_html():
    import io
    from openpyxl import load_workbook
    r = client.get("/api/shifts/TPA-01/S01/report.xlsx")
    assert r.status_code == 200
    wb = load_workbook(io.BytesIO(r.content))
    assert {"Итог смены", "Остановки", "По причинам"} <= set(wb.sheetnames)
    vals = {row[0].value: row[1].value for row in wb["Итог смены"].iter_rows()}
    assert round(vals["OEE"], 4) == 0.76 and vals["Недовыпуск, шт"] == 132
    h = client.get("/api/shifts/TPA-01/S01/report.html")
    assert h.status_code == 200 and "76,0 %" in h.text and "88,9 %" in h.text


def test_pages_served():
    for path in ("/", "/live"):
        r = client.get(path)
        assert r.status_code in (200, 503) and "<html" in r.text.lower() or "<!doctype" in r.text.lower()
