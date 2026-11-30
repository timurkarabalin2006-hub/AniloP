"""ИИ-слой: локальная модель (CatBoost + Байес), противоречия, сводка, обучение на решениях мастера."""

import json
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.environ.setdefault("DB_PATH", str(Path(tempfile.mkdtemp()) / "test.db"))


from backend.classifier import classify, get_model, retrain  # noqa: E402
from backend.evaluate import evaluate  # noqa: E402

TRAIN = ROOT / "data" / "train_reasons.csv"
MODEL = get_model(TRAIN)
CONFLICT = (
    "Сработала защита гидронасоса",
    "В сменном журнале указано ожидание материала. Связь с аварией не подтверждена.",
)


def test_conflict_asks_to_clarify():
    """Кейс: записи станка и мастера противоречат — модель просит мастера уточнить причину."""
    out = classify(*CONFLICT, MODEL)
    assert out["engine"].startswith("local")
    assert out["conflict"] and out["needs_review"]
    assert out["question"]


def test_single_record_is_enough():
    assert classify("Нижний уровень в бункере", None, MODEL)["category"] == "ожидание сырья"


def _s01_report():
    """ML-сервис и отчёт S01 в том виде, в каком его присылает основной API (NestJS)."""
    from fastapi.testclient import TestClient

    from backend.ml_service import app

    report = json.loads((ROOT / "tests" / "fixtures" / "s01_report.json").read_text(encoding="utf-8"))
    return TestClient(app), report


def test_rule_summary_s01():
    client, r = _s01_report()
    s = client.post("/summary", json={"report": r}).json()
    assert s["engine"] == "правила"
    assert "76,0 %" in s["headline"] and "132" in s["headline"]
    assert s["losses"]["остановки"] == 200 and s["losses"]["брак"] == 72
    assert s["actions"]


def test_summary_undefined_oee():
    """S10-подобная смена: при неполных данных сводка не называет OEE смены цифрой."""
    client, r = _s01_report()
    note = "OEE смены не определён: нет связи 100 мин (данные за 78% смены)."
    s = client.post("/summary", json={"report": {**r, "oee_defined": False, "oee_note": note}}).json()
    assert s["headline"].startswith("OEE не определён")
    assert s["bullets"][0] == note


S01_MSG = ("Зафиксировано падение давления в контуре", "S01-A0")
S01_NOTE = ("Устранили течь, после проверки запустились.", "S01-N0")


def _s01() -> dict:
    return classify(S01_MSG[0], S01_NOTE[0], MODEL, message_id=S01_MSG[1], note_id=S01_NOTE[1])


def test_explanation_cites_both_records():
    """Кейс: объяснение 09:40 ссылается на обе записи S01-A0 и S01-N0 и их слова."""
    out = _s01()
    assert out["category"] == "поломка"
    assert "S01-A0" in out["explanation"] and "S01-N0" in out["explanation"]
    ev = {e["record_id"]: e for e in out["evidence"]}
    assert set(ev) == {"S01-A0", "S01-N0"}
    assert ev["S01-A0"]["quotes"] and all(q in S01_MSG[0] for q in ev["S01-A0"]["quotes"])
    assert ev["S01-N0"]["quotes"] and all(q in S01_NOTE[0] for q in ev["S01-N0"]["quotes"])


def test_learns_from_master():
    phrase = "Сорвало резьбу на сопле"
    before = classify(None, phrase, get_model(TRAIN))["category"]
    target = "поломка" if before != "поломка" else "иное"
    model = retrain(TRAIN, [{"note": phrase, "category": target}] * 3)
    assert classify(None, phrase, model)["category"] == target
    retrain(TRAIN, [])


def test_holdout_accuracy_floor():
    r = evaluate()
    assert r["local"] / r["n"] >= 0.7


def test_shap_explain_tokens():
    """SHAP показывает, какие слова повлияли на решение локальной модели."""
    out = classify(None, "Нет гранулы, бункер пустой, ждём материал", MODEL)
    assert out["category"] == "ожидание сырья"
    toks = out["explain_tokens"].get("note", [])
    words = {t["token"] for t in toks}
    assert words & {"гранулы", "бункер", "материал", "пустой"}
    assert all(isinstance(t["weight"], float) for t in toks)
