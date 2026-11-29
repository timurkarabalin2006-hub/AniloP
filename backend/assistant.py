"""ИИ-помощник по смене: сводка «что случилось и что делать» и ответы на вопросы мастера.

С ключом языковой модели текст пишет модель по фактам отчёта (цифры она не придумывает —
все числа передаются ей готовыми). Без ключа сводку строят правила, ответы на вопросы недоступны.
"""

from __future__ import annotations

import json

from . import llm


def _n(x: float, d: int = 1) -> str:
    """Число по-русски: десятичная запятая, пробел между разрядами."""
    return f"{x:,.{d}f}".replace(",", " ").replace(".", ",")


ACTIONS = {
    "поломка": "Разобрать отказ с ремонтной службой и внести узел в план профилактики — повторная поломка "
    "стоит больше всего времени.",
    "переналадка": "Сократить переналадку: готовить пресс-форму, материал и инструмент до остановки "
    "(внешняя переналадка, SMED).",
    "ожидание сырья": "Подвозить гранулу по сигналу «низкий уровень», а не по пустому бункеру; "
    "проверить график подачи материала на смену.",
    "иное": "Разобрать организационные остановки (проверки, тара, ожидание людей) — их можно перенести на перерыв.",
}


def losses(r: dict) -> dict:
    """Потери выпуска в штуках: остановки, скорость, брак, нет данных."""
    per_item = r["ideal_min"] / r["produced"] if r["produced"] else 0
    if not per_item:
        return {"остановки": 0, "скорость": 0, "брак": r.get("rejected", 0), "нет данных": 0}
    return {
        "остановки": round((r["planned_min"] - r["no_signal_min"] - r["run_min"]) / per_item),
        "скорость": round((r["run_min"] - r["ideal_min"]) / per_item),
        "брак": r["rejected"],
        "нет данных": round(r["no_signal_min"] / per_item),
    }


def _facts(r: dict, peers: dict | None) -> dict:
    """Компактные факты смены для модели и для правил."""
    stops = [
        {
            "время": f"{s['start'][11:16]}–{s['end'][11:16]}",
            "мин": s["minutes"],
            "причина": s["final_category"],
            "статус": s["status"],
            "станок": (s.get("message") or {}).get("text"),
            "мастер": (s.get("note") or {}).get("comment"),
        }
        for s in r["stops"]
    ]
    return {
        "смена": r["shift_id"],
        "станок": r["machine_id"],
        "изделие": r["product"],
        # при неполных данных OEE смены не определён — модели передаём пояснение, а не цифру
        "OEE_%": round(r["oee"] * 100, 1) if r.get("oee_defined", True) else None,
        "OEE_не_определён_почему": r.get("oee_note"),
        "доступность_%": round(r["availability"] * 100, 1),
        "производительность_%": round(r["performance"] * 100, 1),
        "качество_%": round(r["quality"] * 100, 1),
        "план_годных": r["target_good"],
        "годных": r["good"],
        "недовыпуск": r["shortfall"],
        "брак": r["rejected"],
        "теоретический_максимум": r["theoretical_max"],
        "потери_шт": losses(r),
        "простой_по_причинам_мин": r["minutes_by_reason"],
        "медленных_циклов": r["slow_cycles"],
        "потеря_на_медленных_циклах_мин": r["slow_loss_min"],
        "остановки": stops,
        "предупреждения_по_данным": r["warnings"],
        "средний_OEE_станка_%": round(peers["avg_oee"] * 100, 1) if peers else None,
        "смен_станка_в_базе": peers["count"] if peers else None,
    }


def rule_summary(r: dict, peers: dict | None = None) -> dict:
    L = losses(r)
    main_loss = max(("остановки", "скорость", "брак"), key=lambda k: L[k])
    reasons = {k: v for k, v in r["minutes_by_reason"].items() if v > 0}
    top = max(reasons, key=reasons.get) if reasons else None
    # при неполных данных (потеря связи, ОТК не по всей смене) OEE смены не определён
    oee_text = (
        f"OEE {_n(r['oee'] * 100)} %" if r.get("oee_defined", True) else "OEE не определён (неполные данные)"
    )
    headline = (
        f"{oee_text}, недовыпуск {_n(r['shortfall'], 0)} шт. "
        f"Больше всего выпуска потеряно на {'остановках' if main_loss == 'остановки' else 'скорости' if main_loss == 'скорость' else 'браке'} "
        f"(около {_n(L[main_loss], 0)} шт)."
    )
    bullets = []
    if top:
        bullets.append(f"Простой {r['stop_min']:.0f} мин, из них «{top}» — {reasons[top]:.0f} мин.")
    if r["slow_cycles"]:
        bullets.append(
            f"{r['slow_cycles']} медленных циклов (>5 % от нормы), потеряно {_n(r['slow_loss_min'])} мин работы."
        )
    if r["rejected"]:
        bullets.append(
            f"Брак {r['rejected']} шт ({_n(r['rejected'] / max(r['produced'], 1) * 100)} % выпуска)."
        )
    if r.get("oee_note"):
        bullets.insert(0, r["oee_note"])
    if peers and peers["count"] > 1 and r.get("oee_defined", True):
        d = (r["oee"] - peers["avg_oee"]) * 100
        bullets.append(
            f"{'Выше' if d >= 0 else 'Ниже'} среднего по станку {r['machine_id']} на {_n(abs(d))} п.п. "
            f"(среднее {_n(peers['avg_oee'] * 100)} % по {peers['count']} сменам)."
        )
    actions = []
    if top:
        actions.append(ACTIONS.get(top, ACTIONS["иное"]))
    if main_loss == "скорость" or r["slow_cycles"] > 50:
        actions.append(
            "Проверить режим цикла (охлаждение, выталкивание, температура формы): "
            "время цикла выше нормы — тихая потеря без остановок."
        )
    if r["quality"] < 0.97:
        actions.append("Разобрать брак с ОТК по видам дефектов и привязать к времени смены.")
    questions = [
        f"Остановка {s['start'][11:16]}: {s['model'].get('question') or 'уточните причину'}"
        for s in r["stops"]
        if s["status"] == "требует проверки"
    ]
    if r["warnings"]:
        questions.append("Проверить связь со станком: часть смены без данных, показатели оценочные.")
    return {
        "headline": headline,
        "bullets": bullets,
        "actions": actions[:3],
        "questions": questions,
        "engine": "правила",
    }


_SUMMARY_SYS = """Ты — ИИ-помощник мастера смены на заводе литья пластмасс (термопластавтоматы).
По фактам смены напиши короткий разбор для мастера и начальника цеха. Пиши по-русски, просто и конкретно,
как опытный технолог. Используй ТОЛЬКО числа из фактов, ничего не выдумывай и не пересчитывай.
Ответ — только JSON:
{"headline": "одно предложение: итог смены и главная потеря",
 "bullets": ["2-4 факта: что съело выпуск, с цифрами"],
 "actions": ["1-3 конкретных действия на следующую смену, по главным потерям"],
 "questions": ["что мастеру уточнить: остановки со статусом «требует проверки», проблемы данных; пусто если нечего"]}"""


def summary(r: dict, peers: dict | None = None) -> dict:
    base = rule_summary(r, peers)
    if not llm.enabled():
        return base
    data = llm.chat_json(_SUMMARY_SYS, json.dumps(_facts(r, peers), ensure_ascii=False), max_tokens=700)
    if not data or not data.get("headline"):
        return base
    out = {
        k: (data.get(k) if isinstance(data.get(k), list) else base[k])
        for k in ("bullets", "actions", "questions")
    }
    out["headline"] = str(data["headline"])
    out["engine"] = f"{llm.provider()}:{llm.model_name()}"
    return out


_ASK_SYS = """Ты — ИИ-помощник мастера смены на заводе литья пластмасс. Отвечай на вопрос мастера по фактам смены
коротко (до 5 предложений), по-русски, конкретно. Используй только числа из фактов. Если в фактах нет ответа —
так и скажи и подскажи, где посмотреть. Показатели (OEE, A, P, Q, потери) уже посчитаны системой — не пересчитывай их и не придумывай числа.
Если просят сценарий «что если» или новый расчёт, ответь, что расчёт делает система, и назови только готовые цифры."""


def ask(r: dict, question: str, peers: dict | None = None) -> dict:
    if not llm.enabled():
        return {
            "answer": "Свободные вопросы работают с ключом языковой модели (ANTHROPIC_API_KEY или "
            "OPENAI_API_KEY в файле .env). Сводка смены и разбор остановок доступны и без него.",
            "engine": "нет ключа",
        }
    facts = json.dumps(_facts(r, peers), ensure_ascii=False)
    text = llm.chat(_ASK_SYS, f"Факты смены:\n{facts}\n\nВопрос мастера: {question}", max_tokens=500)
    if not text:
        return {
            "answer": "Модель сейчас недоступна (нет сети или лимит). Попробуйте позже.",
            "engine": "ошибка",
        }
    return {"answer": text.strip(), "engine": f"{llm.provider()}:{llm.model_name()}"}
