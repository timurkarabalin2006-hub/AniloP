"""Сводка смены «что случилось и что делать»: правила по цифрам отчёта, без внешних сервисов."""

from __future__ import annotations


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


def summary(r: dict, peers: dict | None = None) -> dict:
    return rule_summary(r, peers)
