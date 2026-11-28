"""ИИ-слой: языковая модель (подменяется заглушкой), откат, сводка, обучение на решениях мастера."""
import json
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.environ.setdefault("DB_PATH", str(Path(tempfile.mkdtemp()) / "test.db"))

import pytest  # noqa: E402

from backend import assistant, llm  # noqa: E402
from backend.classifier import classify, get_model, retrain  # noqa: E402
from backend.evaluate import evaluate  # noqa: E402

TRAIN = ROOT / "data" / "train_reasons.csv"
MODEL = get_model(TRAIN)
CONFLICT = ("Сработала защита гидронасоса",
            "В сменном журнале указано ожидание материала. Связь с аварией не подтверждена.")


@pytest.fixture
def no_key(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)


@pytest.fixture
def fake_llm(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    calls = []

    def chat(system, user, max_tokens=600):
        calls.append(user)
        if "Факты смены" in user:
            return "Главная потеря — поломка в 09:40."
        if user.startswith("{"):
            return json.dumps({"headline": "ИИ-итог", "bullets": ["a"], "actions": ["b"], "questions": []})
        return json.dumps({"category": "ожидание сырья", "confidence": 0.8, "conflict": False,
                           "needs_review": False, "explanation": "По журналу ждали материал.",
                           "question": ""}, ensure_ascii=False)
    monkeypatch.setattr(llm, "chat", chat)
    return calls


def test_llm_used_and_conflict_kept(fake_llm):
    out = classify(*CONFLICT, MODEL, use_llm=True, context={"start": "2026-11-01T13:48:00", "end": "2026-11-01T14:08:00",
                                                            "minutes": 20},
                   examples=[{"message": "x", "note": "Ждали гранулу", "category": "ожидание сырья"}])
    assert out["engine"].startswith("anthropic:")
    assert out["category"] == "ожидание сырья"
    assert out["conflict"] and out["needs_review"]          # локальная модель нашла противоречие — не теряем
    assert out["question"]                                    # мастеру задан вопрос
    assert "Ждали гранулу" in fake_llm[0] and "20 мин" in fake_llm[0]   # примеры и контекст ушли в модель


def test_llm_bad_answer_falls_back(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    monkeypatch.setattr(llm, "chat", lambda *a, **k: "не JSON")
    out = classify(*CONFLICT, MODEL, use_llm=True)
    assert out["engine"].startswith("local")


def test_llm_network_error_falls_back(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    monkeypatch.setattr(llm, "chat", lambda *a, **k: None)
    assert classify("Нижний уровень в бункере", None, MODEL)["category"] == "ожидание сырья"


def test_provider_selection(monkeypatch, no_key):
    assert not llm.enabled()
    monkeypatch.setenv("OPENAI_API_KEY", "x")
    assert llm.provider() == "openai"
    monkeypatch.setenv("ANTHROPIC_API_KEY", "y")
    assert llm.provider() == "anthropic"


def _s01_report():
    from fastapi.testclient import TestClient
    from backend.main import app
    return TestClient(app), TestClient(app).get("/api/shifts/TPA-01/S01").json()


def test_rule_summary_s01(no_key):
    client, r = _s01_report()
    s = client.get("/api/shifts/TPA-01/S01/summary").json()
    assert s["engine"] == "правила"
    assert "76,0 %" in s["headline"] and "132" in s["headline"]
    assert s["losses"]["остановки"] == 200 and s["losses"]["брак"] == 72
    assert s["actions"]


def test_llm_summary_and_ask(fake_llm):
    client, r = _s01_report()
    s = client.get("/api/shifts/TPA-01/S01/summary").json()
    assert s["headline"] == "ИИ-итог" and s["engine"].startswith("anthropic")
    a = client.post("/api/shifts/TPA-01/S01/ask", json={"question": "Почему недовыпуск?"}).json()
    assert "поломка" in a["answer"]


def test_ask_without_key(no_key):
    client, _ = _s01_report()
    a = client.post("/api/shifts/TPA-01/S01/ask", json={"question": "Что случилось?"}).json()
    assert "ключ" in a["answer"]


def test_learns_from_master():
    phrase = "Сорвало резьбу на сопле"
    before = classify(None, phrase, get_model(TRAIN), use_llm=False)["category"]
    target = "поломка" if before != "поломка" else "иное"
    model = retrain(TRAIN, [{"note": phrase, "category": target}] * 3)
    assert classify(None, phrase, model, use_llm=False)["category"] == target
    retrain(TRAIN, [])


def test_holdout_accuracy_floor():
    r = evaluate(use_llm=False)
    assert r["local"] / r["n"] >= 0.7


def test_shap_explain_tokens():
    """SHAP показывает, какие слова повлияли на решение локальной модели."""
    out = classify(None, "Нет гранулы, бункер пустой, ждём материал", MODEL, use_llm=False)
    assert out["category"] == "ожидание сырья"
    toks = out["explain_tokens"].get("note", [])
    words = {t["token"] for t in toks}
    assert words & {"гранулы", "бункер", "материал", "пустой"}
    assert all(isinstance(t["weight"], float) for t in toks)
