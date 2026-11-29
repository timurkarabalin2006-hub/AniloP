"""Расчёт OEE смены и сборка остановок.

OEE = Доступность × Производительность × Качество
  Доступность      = время работы / плановое время (учтённое данными)
  Производительность = идеальное время на выпуск / время работы
  Качество         = годные / выпуск

Плановое время берётся из shifts.planned_seconds (перерыв уже вычтен).
Минуты остановки — по границам STOP (так требует кейс).
"""
from __future__ import annotations

from dataclasses import dataclass, field, asdict
from datetime import datetime

from .data_loader import Shift, State

CATEGORIES = ["поломка", "переналадка", "ожидание сырья", "иное"]


@dataclass
class Stop:
    record_id: str
    start: str
    end: str
    minutes: float
    message: dict | None
    note: dict | None


@dataclass
class ShiftReport:
    key: str
    machine_id: str
    shift_id: str
    product: str
    start: str
    end: str
    source: str
    planned_min: float
    run_min: float
    stop_min: float
    no_signal_min: float
    break_min: float
    data_coverage: float          # доля планового времени, покрытая сигналом
    produced: int
    rejected: int
    good: int
    quality_scope: str
    target_good: int
    shortfall: int                # недовыпуск = план годных − факт
    theoretical_max: int          # предел при идеальном цикле
    ideal_min: float
    availability: float
    performance: float
    quality: float
    oee: float
    cycles_count: int
    cycles_produced: int
    slow_cycles: int              # циклы длиннее идеального более чем на 5 %
    slow_loss_min: float          # потери времени на замедленных циклах
    warnings: list[str] = field(default_factory=list)
    stops: list[Stop] = field(default_factory=list)
    timeline: list[dict] = field(default_factory=list)
    hourly: list[dict] = field(default_factory=list)  # почасовой сменный лист

    def to_dict(self) -> dict:
        return asdict(self)


def _overlap(a0: datetime, a1: datetime, b0: datetime, b1: datetime) -> float:
    return max(0.0, (min(a1, b1) - max(a0, b0)).total_seconds())


def _clip(st: State, s: Shift) -> float:
    return _overlap(st.start, st.end, s.start, s.end)


def match_stop(stop: State, s: Shift) -> tuple[dict | None, dict | None]:
    """Сообщение станка внутри [start, end); заметка мастера с наибольшим перекрытием."""
    msg = next((m for m in s.messages if stop.start <= m.time < stop.end), None)
    best, best_ov = None, 0.0
    for n in s.notes:
        ov = _overlap(stop.start, stop.end, n.start, n.end)
        if ov > best_ov:
            best, best_ov = n, ov
    message = {"record_id": msg.record_id, "time": msg.time.isoformat(), "text": msg.text} if msg else None
    note = ({"record_id": best.record_id, "start": best.start.isoformat(), "end": best.end.isoformat(),
             "comment": best.comment, "overlap_min": round(best_ov / 60, 1)} if best else None)
    return message, note


def compute(s: Shift) -> ShiftReport:
    warnings: list[str] = []
    sec = {"RUN": 0.0, "STOP": 0.0, "BREAK": 0.0, "NO_SIGNAL": 0.0}
    for st in s.states:
        sec[st.state] = sec.get(st.state, 0.0) + _clip(st, s)

    planned = float(s.planned_seconds)
    covered = planned - sec["NO_SIGNAL"]
    run = covered - sec["STOP"]
    if abs(run - sec["RUN"]) > 60:
        warnings.append(f"Время RUN по журналу ({sec['RUN']/60:.0f} мин) расходится с расчётом "
                        f"план − остановки ({run/60:.0f} мин).")
    if sec["NO_SIGNAL"] > 0:
        warnings.append(f"Потеря связи {sec['NO_SIGNAL']/60:.0f} мин: показатели рассчитаны по "
                        f"покрытому сигналом времени ({covered/planned:.0%} смены).")

    cyc_prod = sum(c.produced for c in s.cycles)
    if s.produced is None:
        produced, rejected, scope = cyc_prod, 0, "cycles_only"
        warnings.append("Нет сводки ОТК: выпуск взят по циклам, брак неизвестен.")
    else:
        produced, rejected, scope = s.produced, s.rejected or 0, s.quality_scope or "whole_shift"
        if scope == "whole_shift" and s.cycles and cyc_prod != produced:
            warnings.append(f"Выпуск по циклам ({cyc_prod}) не совпадает со сводкой ОТК ({produced}).")
        if scope == "observed_cycles_only":
            warnings.append("Сводка ОТК только по зарегистрированным циклам — выпуск за время без связи не учтён.")
    good = produced - rejected

    per_item = s.ideal_cycle_s / s.active_cavities
    ideal = produced * per_item
    availability = run / covered if covered else 0.0
    performance = ideal / run if run else 0.0
    quality = good / produced if produced else 0.0
    oee = availability * performance * quality

    slow = [c for c in s.cycles if c.duration_s > s.ideal_cycle_s * 1.05]
    slow_loss = sum(c.duration_s - s.ideal_cycle_s for c in slow)

    stops: list[Stop] = []
    for st in s.states:
        if st.state != "STOP":
            continue
        message, note = match_stop(st, s)
        stops.append(Stop(st.record_id, st.start.isoformat(), st.end.isoformat(),
                          round(_clip(st, s) / 60, 2), message, note))

    span = (s.end - s.start).total_seconds()
    timeline = [{"record_id": st.record_id, "state": st.state,
                 "start": st.start.isoformat(), "end": st.end.isoformat(),
                 "left": round((st.start - s.start).total_seconds() / span * 100, 3),
                 "width": round(st.seconds / span * 100, 3)} for st in s.states]

    hourly = _hourly(s)

    return ShiftReport(
        key=s.key, machine_id=s.machine_id, shift_id=s.shift_id, product=s.product,
        start=s.start.isoformat(), end=s.end.isoformat(), source=s.source,
        planned_min=planned / 60, run_min=run / 60, stop_min=sec["STOP"] / 60,
        no_signal_min=sec["NO_SIGNAL"] / 60, break_min=sec["BREAK"] / 60,
        data_coverage=covered / planned if planned else 0.0,
        produced=produced, rejected=rejected, good=good, quality_scope=scope,
        target_good=s.target_good, shortfall=max(0, s.target_good - good),
        theoretical_max=int(planned // per_item), ideal_min=ideal / 60,
        availability=availability, performance=performance, quality=quality, oee=oee,
        cycles_count=len(s.cycles), cycles_produced=cyc_prod,
        slow_cycles=len(slow), slow_loss_min=round(slow_loss / 60, 1),
        warnings=warnings, stops=stops, timeline=timeline, hourly=hourly,
    )


def _hourly(s: Shift) -> list[dict]:
    """Почасовой разрез смены, как сменный лист у мастера: минуты работы/остановок/перерыва,
    выпуск по циклам и почасовая норма (план годных, разложенный на плановые минуты)."""
    from datetime import timedelta

    planned_min = s.planned_seconds / 60 or 1
    out = []
    t = s.start.replace(minute=0, second=0, microsecond=0)
    while t < s.end:
        t1 = t + timedelta(hours=1)
        a0, a1 = max(t, s.start), min(t1, s.end)
        mins = {"RUN": 0.0, "STOP": 0.0, "BREAK": 0.0, "NO_SIGNAL": 0.0}
        for st in s.states:
            mins[st.state] = mins.get(st.state, 0.0) + _overlap(st.start, st.end, a0, a1) / 60
        cyc = [c for c in s.cycles if a0 < c.end <= a1]
        plan_min = max(0.0, (a1 - a0).total_seconds() / 60 - mins["BREAK"])
        out.append({
            "hour": t.isoformat(), "start": a0.isoformat(), "end": a1.isoformat(),
            "run_min": round(mins["RUN"], 1), "stop_min": round(mins["STOP"], 1),
            "break_min": round(mins["BREAK"], 1), "no_signal_min": round(mins["NO_SIGNAL"], 1),
            "produced": sum(c.produced for c in cyc),
            "slow_cycles": sum(1 for c in cyc if c.duration_s > s.ideal_cycle_s * 1.05),
            "target": round(s.target_good * plan_min / planned_min),
        })
        t = t1
    return out


def minutes_by_reason(stops: list[dict]) -> dict[str, float]:
    """stops — список с полем final_category; минуты суммируются по причинам."""
    out = {c: 0.0 for c in CATEGORIES}
    out["не определено"] = 0.0
    for st in stops:
        cat = st.get("final_category") or "не определено"
        out[cat if cat in out else "иное"] += st["minutes"]
    return {k: round(v, 2) for k, v in out.items()}
