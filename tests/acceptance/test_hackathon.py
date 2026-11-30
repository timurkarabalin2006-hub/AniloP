"""Приёмочные тесты: соответствует ли система требованиям кейса «OEE термопластавтоматов».

Проверяют работающую систему по HTTP — так же, как жюри на защите:
  1. загрузка S01 и экран смены (план, факт, брак, недовыпуск);
  2. расчёт A / P / Q / OEE и исходные величины с единицами;
  3. ИИ на остановке 09:40: категория, объяснение со ссылками на обе записи;
  4. исправление категории мастером: сохранение, перенос минут, OEE не меняется;
  5. эмулятор ТПА (дополнительное задание);
  + требования к решению: противоречия, качество данных, отчёты, роли, запуск, секреты вне репозитория.

Запуск (система должна работать: docker compose up):
    python -m pytest tests/acceptance -v
    ACCEPT_BASE=http://<сервер> ACCEPT_ADMIN_USER=admin ACCEPT_ADMIN_PASS=... python -m pytest tests/acceptance -v

Без запущенной системы тесты пропускаются. Тест загрузки CSV требует логин администратора:
ACCEPT_ADMIN_USER / ACCEPT_ADMIN_PASS, иначе ADMIN_USER / ADMIN_PASS из .env; без них он пропускается.
"""

from __future__ import annotations

import os
import random
import subprocess
import time
from pathlib import Path

import httpx
import pytest
from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[2]
_DOTENV = dotenv_values(ROOT / ".env")
BASE = os.getenv("ACCEPT_BASE", "http://127.0.0.1:8000").rstrip("/")
S01 = "/api/shifts/TPA-01/S01"
STOP_0940 = f"{S01}/stops/S01-D0"
TOL = 0.0001  # допуск жюри ±0,01 процентного пункта


def _server_up() -> bool:
    try:
        return httpx.get(f"{BASE}/api/health", timeout=3).status_code == 200
    except httpx.HTTPError:
        return False


pytestmark = pytest.mark.skipif(not _server_up(), reason=f"система не запущена на {BASE}")


def _admin() -> tuple[str | None, str | None]:
    """Логин администратора: из окружения теста, иначе из .env, по которому запущен сервер."""
    user = os.getenv("ACCEPT_ADMIN_USER") or _DOTENV.get("ADMIN_USER")
    pwd = os.getenv("ACCEPT_ADMIN_PASS") or _DOTENV.get("ADMIN_PASS")
    return user or None, pwd or None


# ------------------------------------------------------------------ помощники
@pytest.fixture(scope="module")
def http():
    with httpx.Client(base_url=BASE, timeout=120) as c:
        yield c


@pytest.fixture(scope="module")
def editor_headers(http) -> dict:
    """Заголовки пользователя с правом правки: без входа в демо-режиме, иначе — мастер/админ из окружения."""
    if not http.get("/api/auth/me").json()["auth_required"]:
        return {}
    user, pwd = _admin()
    if not (user and pwd):
        pytest.skip("на сервере вход обязателен: задайте ACCEPT_ADMIN_USER / ACCEPT_ADMIN_PASS")
    token = http.post("/api/auth/login", json={"username": user, "password": pwd}).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(scope="module")
def s01(http, editor_headers) -> dict:
    http.delete(f"{STOP_0940}/decision", headers=editor_headers)  # исходное состояние: причина от ИИ
    return http.get(S01, headers=editor_headers).json()


def pct(x: float) -> float:
    return round(x * 100, 2)


# ============================================================ 1. Загрузка и экран смены (20 баллов)
def test_1_1_import_s01_csv(http):
    """Жюри: «за загрузку S01 — 10 баллов». Загрузка выданных CSV через API (как кнопкой «Загрузить данные»)."""
    user, pwd = _admin()
    if not (user and pwd):
        pytest.skip("загрузка данных — право администратора: задайте ACCEPT_ADMIN_USER / ACCEPT_ADMIN_PASS")
    token = http.post("/api/auth/login", json={"username": user, "password": pwd}).json()["access_token"]
    folder = ROOT / "data" / "kdr" / "basic" / "S01"
    files = [("files", (p.name, p.read_bytes(), "text/csv")) for p in sorted(folder.glob("*.csv"))]
    r = http.post("/api/import", files=files, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code in (200, 201), r.text
    body = r.json()
    assert "shifts.csv" in body["saved"] and "states.csv" in body["saved"]
    assert body["total"] >= 1


def test_1_2_shift_list_contains_s01(http, editor_headers):
    shifts = http.get("/api/shifts", headers=editor_headers).json()
    assert any(s["shift_id"] == "S01" and s["machine_id"] == "TPA-01" for s in shifts)


def test_1_3_plan_fact_scrap_shortfall(s01):
    """Жюри: план 1500, годные 1368, общий выпуск 1440, брак 72, недовыпуск 132."""
    assert s01["target_good"] == 1500
    assert s01["good"] == 1368
    assert s01["produced"] == 1440
    assert s01["rejected"] == 72
    assert s01["shortfall"] == 132
    assert s01["theoretical_max"] == 1800


def test_1_4_shift_screen_is_served(http):
    """Экран мастера открывается в браузере."""
    for path in ("/", "/live"):
        r = http.get(path)
        assert r.status_code == 200 and '<div id="root"' in r.text, path


# ============================================================ 2. Расчёт (30 баллов)
def test_2_1_availability(s01):
    """Доступность 400 / 450 = 88,89 %."""
    assert abs(pct(s01["availability"]) - 88.89) <= 0.01


def test_2_2_performance(s01):
    """Производительность 21 600 / 24 000 = 90 %."""
    assert abs(pct(s01["performance"]) - 90.0) <= 0.01


def test_2_3_quality(s01):
    """Качество 1368 / 1440 = 95 %."""
    assert abs(pct(s01["quality"]) - 95.0) <= 0.01


def test_2_4_oee(s01):
    """OEE = 0,8889 × 0,90 × 0,95 = 76 %."""
    assert abs(pct(s01["oee"]) - 76.0) <= 0.01
    assert abs(s01["oee"] - s01["availability"] * s01["performance"] * s01["quality"]) < TOL
    assert s01["oee_defined"] is True


def test_2_5_source_quantities_with_units(s01):
    """Исходные величины: смена 480 мин, перерыв 30, план 450, простой 50, работа 400 мин;
    идеальное время 21 600 с, фактическое время работы 24 000 с."""
    assert s01["planned_min"] == 450
    assert s01["break_min"] == 30
    assert s01["stop_min"] == 50
    assert s01["run_min"] == 400
    assert round(s01["ideal_min"] * 60) == 21600
    assert round(s01["run_min"] * 60) == 24000


# ============================================================ 3. Применение ИИ (30 баллов)
def _stop_0940(report: dict) -> dict:
    return next(s for s in report["stops"] if s["record_id"] == "S01-D0")


def test_3_1_model_is_called(s01):
    """Жюри: вызов модели на защите — у остановки есть ответ модели, а не заглушка."""
    m = _stop_0940(s01)["model"]
    assert m["engine"] and m["engine"] != "нет модели"
    assert 0 < m["confidence"] <= 1


def test_3_2_category_breakdown(s01):
    """S01-D0 09:40–10:10, 30 мин: «падение давления» + «устранили течь» → поломка."""
    st = _stop_0940(s01)
    assert st["start"][11:16] == "09:40" and st["end"][11:16] == "10:10"
    assert st["minutes"] == 30
    assert st["model"]["category"] == "поломка"


def test_3_3_explanation_links_both_records(s01):
    """Объяснение со ссылками на обе записи S01-A0 (станок) и S01-N0 (мастер, заметка с 09:41)."""
    st = _stop_0940(s01)
    assert st["message"]["record_id"] == "S01-A0"
    assert st["note"]["record_id"] == "S01-N0"
    assert st["note"]["start"][11:16] == "09:41"
    m = st["model"]
    assert "S01-A0" in m["explanation"] and "S01-N0" in m["explanation"]
    ev = {e["record_id"]: e for e in m["evidence"]}
    assert set(ev) == {"S01-A0", "S01-N0"}
    # цитаты — дословные фрагменты своих записей
    assert ev["S01-A0"]["quotes"] and all(q in st["message"]["text"] for q in ev["S01-A0"]["quotes"])
    assert ev["S01-N0"]["quotes"] and all(q in st["note"]["comment"] for q in ev["S01-N0"]["quotes"])


def test_3_4_second_stop_raw_material(s01):
    """Вторая остановка S01: 14:00–14:20, «нижний уровень в бункере» + «гранулу подвезли» → ожидание сырья."""
    st = next(s for s in s01["stops"] if s["record_id"] == "S01-D2")
    assert st["minutes"] == 20 and st["model"]["category"] == "ожидание сырья"


def test_3_5_contradiction_asks_to_clarify(http, editor_headers):
    """Требование кейса: при противоречии записей предложить уточнить причину.
    S04-D2: станок — «защита гидронасоса», мастер — «ожидание материала, связь с аварией не подтверждена»."""
    r = http.get("/api/shifts/TPA-02/S04", headers=editor_headers).json()
    st = next(s for s in r["stops"] if s["record_id"] == "S04-D2")
    assert st["model"]["needs_review"] is True
    assert st["status"] == "требует проверки"


def test_3_6_categories_are_the_four_of_the_case(http):
    assert http.get("/api/config").json()["categories"] == [
        "поломка",
        "переналадка",
        "ожидание сырья",
        "иное",
    ]


# ============================================================ 4. Исправление (20 баллов)
def test_4_1_master_changes_category_and_it_is_saved(http, editor_headers, s01):
    """Жюри: заменить категорию первой остановки на «иное» и повторно открыть событие."""
    r = http.post(
        f"{STOP_0940}/decision", json={"category": "иное", "comment": "приёмка"}, headers=editor_headers
    )
    assert r.status_code in (200, 201), r.text
    try:
        reopened = _stop_0940(http.get(S01, headers=editor_headers).json())
        assert reopened["final_category"] == "иное"
        assert reopened["status"] == "подтверждено мастером"
        assert reopened["decision"]["category"] == "иное"
        history = http.get(f"{STOP_0940}/history", headers=editor_headers).json()
        assert history and history[0]["category"] == "иное" and history[0]["model_category"] == "поломка"
    finally:
        http.delete(f"{STOP_0940}/decision", headers=editor_headers)


def test_4_2_minutes_move_downtime_and_oee_unchanged(http, editor_headers, s01):
    """30 мин переходят в «иное», 20 мин остаются «ожидание сырья», простой 50 мин, OEE 76 %."""
    r = http.post(f"{STOP_0940}/decision", json={"category": "иное"}, headers=editor_headers).json()
    try:
        m = r["minutes_by_reason"]
        assert m["иное"] == 30 and m["ожидание сырья"] == 20 and m["поломка"] == 0
        assert sum(m.values()) == 50
        assert abs(pct(r["oee"]) - 76.0) <= 0.01
    finally:
        http.delete(f"{STOP_0940}/decision", headers=editor_headers)


def test_4_3_unknown_category_rejected(http, editor_headers):
    r = http.post(f"{STOP_0940}/decision", json={"category": "что-то"}, headers=editor_headers)
    assert r.status_code == 400


# ============================================================ 5. Эмулятор ТПА (дополнительное задание)
def test_5_emulator_replays_s01_in_order(http, editor_headers):
    """Эмулятор воспроизводит S01 в ускоренном времени, события приходят по порядку;
    первая остановка — 09:40, итог выпуска — 1440."""
    run = http.post("/api/live/start", json={"shift": "S01", "speed": 3000}, headers=editor_headers)
    assert run.status_code in (200, 201), run.text
    run_id = run.json()["run_id"]
    events, state, last, deadline = [], {}, 0, time.time() + 90
    while time.time() < deadline:
        state = http.get(f"/api/live/{run_id}", params={"after": last}, headers=editor_headers).json()
        if state.get("ready"):
            events += state["events"]
            last = state["last_id"]
            if state["finished"]:
                break
        time.sleep(1)
    assert state.get("finished"), "эмулятор не доиграл смену за 90 с"
    times = [e["time"] for e in events]
    assert times == sorted(times), "события пришли не по порядку"
    assert events[0]["type"] == "shift_start" and events[-1]["type"] == "shift_end"
    first_stop = next(e for e in events if e["type"] == "state_start" and e["state"] == "STOP")
    assert first_stop["time"][11:16] == "09:40"
    assert state["report"]["cycles_produced"] == 1440
    assert abs(pct(state["report"]["oee"]) - 76.0) <= 0.01


# ============================================================ требования к решению и готовность к пилоту
def test_6_1_incomplete_data_is_not_called_oee(http, editor_headers):
    """S10: потеря связи 100 мин и ОТК только по циклам — OEE смены не выдаётся за точный, показано покрытие."""
    r = http.get("/api/shifts/TPA-02/S10", headers=editor_headers).json()
    assert r["no_signal_min"] == 100
    assert r["oee_defined"] is False and "не определён" in r["oee_note"]
    assert abs(r["data_coverage"] - 350 / 450) < TOL


def test_6_2_slowdowns_explain_performance_loss(s01):
    """Расширение: потеря производительности S01 (24 000 − 21 600 с = 40 мин) — это 4 серии медленных циклов."""
    series = s01["slow_series"]
    assert len(series) == 4
    assert sum(x["lost_min"] for x in series) == 40


def test_6_3_reports_pdf_and_excel(http, editor_headers):
    """Отчёт смены для руководства: PDF и Excel."""
    pdf = http.get(f"{S01}/report.pdf", headers=editor_headers)
    if pdf.status_code == 503:
        pytest.skip("на этой машине нет Chromium для PDF (в Docker он есть)")
    assert pdf.content[:4] == b"%PDF"
    xlsx = http.get(f"{S01}/report.xlsx", headers=editor_headers)
    assert xlsx.content[:2] == b"PK"


def test_6_4_viewer_cannot_change_reasons(http):
    """Роли: новый пользователь (просмотр) не может менять причину; это может мастер."""
    name = f"accept{random.randint(10_000, 99_999)}"
    r = http.post(
        "/api/auth/register", json={"username": name, "password": "accept-pass-1", "title": "Приёмка"}
    )
    if r.status_code == 403:
        pytest.skip("регистрация закрыта (REGISTRATION_OPEN=false)")
    assert r.json()["user"]["role"] == "viewer"
    headers = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert http.get("/api/shifts", headers=headers).status_code == 200
    assert http.post(f"{STOP_0940}/decision", json={"category": "иное"}, headers=headers).status_code == 403
    assert http.get("/api/users", headers=headers).status_code == 403


def test_6_5_api_is_documented(http):
    """Swagger: интеграторы заказчика (1С:ERP) видят API."""
    assert http.get("/docs").status_code == 200


def test_6_6_ml_service_and_explainability(http):
    """ИИ — своя обученная модель (CatBoost + Байес) без облачных сервисов и ключей."""
    cfg = http.get("/api/config").json()
    assert cfg["ml_available"] is True
    assert "llm_enabled" not in cfg


# ============================================================ репозиторий и сдача
def test_7_1_secrets_not_in_repository():
    """Кейс: секреты хранятся вне репозитория; облачные языковые модели не используются."""
    tracked = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True).stdout.split()
    assert ".env" not in tracked
    assert "firmware/tpa_esp32/config.h" not in tracked
    # шаблон ключа собирается из частей, чтобы тест не находил сам себя
    pattern = "|".join(p + "-[A-Za-z0-9]" for p in ("sk" + "-ant", "sk" + "-proj"))
    leaks = subprocess.run(
        ["git", "grep", "-lE", pattern], cwd=ROOT, capture_output=True, text=True
    ).stdout.strip()
    assert not leaks, f"похоже на ключ в файлах: {leaks}"
    reqs = (ROOT / "requirements.txt").read_text(encoding="utf-8").lower().split()
    assert "anthropic" not in reqs and "openai" not in reqs


def test_7_2_jury_answers_not_in_repository():
    """Ответы жюри (stop_answers.csv, shift_answers.csv, смены S11–S12) не попали в репозиторий."""
    tracked = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True).stdout
    for name in ("stop_answers", "shift_answers", "slow_series.csv", "jury/"):
        assert name not in tracked


def test_7_3_launch_instructions_in_readme():
    """Сдача: работающий прототип, код и инструкция запуска."""
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert "docker compose up --build" in readme
    assert (ROOT / "docker-compose.yml").exists() and (ROOT / "deploy" / "ORACLE.md").exists()
