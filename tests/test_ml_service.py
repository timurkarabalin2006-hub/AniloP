"""ML-сервис (backend/ml_service.py): классификация остановок, дообучение, эмулятор.

Расчёт OEE и сценарий мастера проверяются тестами NestJS (api/test). Запуск: python -m pytest -q
"""

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.environ.pop("ANTHROPIC_API_KEY", None)
os.environ.pop("OPENAI_API_KEY", None)

from fastapi.testclient import TestClient  # noqa: E402

from backend.classifier import classify_local, get_model  # noqa: E402
from backend.data_loader import load_all  # noqa: E402
from backend.ml_service import app  # noqa: E402
from emulator.tpa_emulator import build_events  # noqa: E402

MODEL = get_model(ROOT / "data" / "train_reasons.csv")
client = TestClient(app)


def test_health_and_config():
    assert client.get("/health").json() == {"ok": True}
    cfg = client.get("/config").json()
    assert cfg["engine"] == "local" and "поломка" in cfg["categories"]


def test_classify_s01_0940_with_evidence():
    out = client.post(
        "/classify",
        json={
            "message": "Зафиксировано падение давления в контуре",
            "message_id": "S01-A0",
            "note": "Устранили течь, после проверки запустились.",
            "note_id": "S01-N0",
        },
    ).json()
    assert out["category"] == "поломка" and out["engine_key"] == "local"
    assert {e["record_id"] for e in out["evidence"]} == {"S01-A0", "S01-N0"}
    assert "S01-A0" in out["explanation"] and "S01-N0" in out["explanation"]


def test_retrain_endpoint():
    phrase = "Сорвало резьбу на сопле"
    r = client.post(
        "/retrain", json={"decisions": [{"message": None, "note": phrase, "category": "поломка"}] * 3}
    )
    assert r.json() == {"ok": True, "decisions": 3}
    assert client.post("/classify", json={"note": phrase}).json()["category"] == "поломка"
    client.post("/retrain", json={"decisions": []})


def test_emulate_unknown_shift():
    r = client.post("/emulate", json={"shift": "S99", "run_id": "x", "server": "http://127.0.0.1:1"})
    assert r.status_code == 404


def test_conflict_detected():
    out = classify_local(
        "Сработала защита гидронасоса",
        "В сменном журнале указано ожидание материала. Связь с аварией не подтверждена.",
        MODEL,
    )
    assert out["conflict"] and out["needs_review"]


def test_agreement():
    out = classify_local("Сработала защита гидронасоса", "Течь гидравлики, вызывали ремонтника", MODEL)
    assert out["category"] == "поломка" and not out["conflict"]


def test_uninformative_needs_review():
    out = classify_local(
        "Автоматический цикл прерван", "Вернулись к работе. Подробностей в журнале нет.", MODEL
    )
    assert out["needs_review"]


def test_emulator_events_in_order():
    s01 = next(s for s in load_all(ROOT / "data" / "kdr").values() if s.shift_id == "S01")
    events = build_events(s01)
    assert events[0]["type"] == "shift_start" and events[-1]["type"] == "shift_end"
    times = [e["time"] for e in events]
    assert times == sorted(times)  # события идут по порядку
    assert sum(e["produced"] for e in events if e["type"] == "cycle") == 1440
    assert (
        next(e for e in events if e["type"] == "state_start" and e["state"] == "STOP")["time"][11:16]
        == "09:40"
    )
