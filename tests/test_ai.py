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

from backend import llm  # noqa: E402
from backend.classifier import classify, get_model, retrain  # noqa: E402
from backend.evaluate import evaluate  # noqa: E402

TRAIN = ROOT / "data" / "train_reasons.csv"
MODEL = get_model(TRAIN)
CONFLICT = (
    "Сработала защита гидронасоса",
    "В сменном журнале указано ожидание материала. Связь с аварией не подтверждена.",
)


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
        return json.dumps(
            {
                "category": "ожидание сырья",
                "confidence": 0.8,
                "conflict": False,
                "needs_review": False,
                "explanation": "По журналу ждали материал.",
                "question": "",
            },
            ensure_ascii=False,
        )

    monkeypatch.setattr(llm, "chat", chat)
    return calls


def test_llm_used_and_conflict_kept(fake_llm):
    out = classify(
        *CONFLICT,
        MODEL,
        use_llm=True,
        context={"start": "2026-11-01T13:48:00", "end": "2026-11-01T14:08:00", "minutes": 20},
        examples=[{"message": "x", "note": "Ждали гранулу", "category": "ожидание сырья"}],
    )
    assert out["engine"].startswith("anthropic:")
    assert out["category"] == "ожидание сырья"
    assert out["conflict"] and out["needs_review"]  # локальная модель нашла противоречие — не теряем
    assert out["question"]  # мастеру задан вопрос
    assert "Ждали гранулу" in fake_llm[0] and "20 мин" in fake_llm[0]  # примеры и контекст ушли в модель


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
    """ML-сервис и отчёт S01 в том виде, в каком его присылает основной API (NestJS)."""
    from fastapi.testclient import TestClient

    from backend.ml_service import app

    report = json.loads((ROOT / "tests" / "fixtures" / "s01_report.json").read_text(encoding="utf-8"))
    return TestClient(app), report


def test_rule_summary_s01(no_key):
    client, r = _s01_report()
    s = client.post("/summary", json={"report": r}).json()
    assert s["engine"] == "правила"
    assert "76,0 %" in s["headline"] and "132" in s["headline"]
    assert s["losses"]["остановки"] == 200 and s["losses"]["брак"] == 72
    assert s["actions"]


def test_summary_undefined_oee(no_key):
    """S10-подобная смена: при неполных данных сводка не называет OEE смены цифрой."""
    client, r = _s01_report()
    note = "OEE смены не определён: нет связи 100 мин (данные за 78% смены)."
    s = client.post("/summary", json={"report": {**r, "oee_defined": False, "oee_note": note}}).json()
    assert s["headline"].startswith("OEE не определён")
    assert s["bullets"][0] == note


def test_llm_summary_and_ask(fake_llm):
    client, r = _s01_report()
    s = client.post("/summary", json={"report": r}).json()
    assert s["headline"] == "ИИ-итог" and s["engine"].startswith("anthropic")
    a = client.post("/ask", json={"report": r, "question": "Почему недовыпуск?"}).json()
    assert "поломка" in a["answer"]


def test_ask_without_key(no_key):
    client, r = _s01_report()
    a = client.post("/ask", json={"report": r, "question": "Что случилось?"}).json()
    assert "ключ" in a["answer"]


S01_MSG = ("Зафиксировано падение давления в контуре", "S01-A0")
S01_NOTE = ("Устранили течь, после проверки запустились.", "S01-N0")


def _s01(use_llm: bool) -> dict:
    return classify(
        S01_MSG[0], S01_NOTE[0], MODEL, use_llm=use_llm, message_id=S01_MSG[1], note_id=S01_NOTE[1]
    )


def test_explanation_cites_both_records(no_key):
    """Кейс: объяснение 09:40 ссылается на обе записи S01-A0 и S01-N0 и их слова."""
    out = _s01(use_llm=False)
    assert out["category"] == "поломка"
    assert "S01-A0" in out["explanation"] and "S01-N0" in out["explanation"]
    ev = {e["record_id"]: e for e in out["evidence"]}
    assert set(ev) == {"S01-A0", "S01-N0"}
    assert ev["S01-A0"]["quotes"] and all(q in S01_MSG[0] for q in ev["S01-A0"]["quotes"])
    assert ev["S01-N0"]["quotes"] and all(q in S01_NOTE[0] for q in ev["S01-N0"]["quotes"])


def test_llm_quotes_validated_and_ids_cited(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    # модель не сослалась на записи и выдумала цитату для заметки
    monkeypatch.setattr(
        llm,
        "chat",
        lambda system, user, max_tokens=600: json.dumps(
            {
                "category": "поломка",
                "confidence": 0.9,
                "conflict": False,
                "needs_review": False,
                "explanation": "Обе записи про неисправность гидравлики.",
                "quotes": {"message": ["ПАДЕНИЕ давления"], "note": ["заменили насос"]},
                "question": "",
            },
            ensure_ascii=False,
        ),
    )
    out = _s01(use_llm=True)
    ev = {e["record_id"]: e for e in out["evidence"]}
    assert ev["S01-A0"]["quotes"] == ["падение давления"]  # регистр как в записи
    assert all(q in S01_NOTE[0] for q in ev["S01-N0"]["quotes"])  # выдуманная цитата отброшена
    assert "S01-A0" in out["explanation"] and "S01-N0" in out["explanation"]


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
