"""Сборка «живой» смены из потока событий эмулятора.

События приходят по мере работы станка; на каждый запрос состояние смены
восстанавливается из событий и считается тем же модулем oee.compute,
что и для загруженных CSV, — одна логика расчёта для истории и для онлайна.
"""
from __future__ import annotations

from datetime import datetime

from .data_loader import Cycle, Message, Note, Shift, State


def build_shift(events: list[dict]) -> tuple[Shift | None, datetime | None, bool]:
    shift: Shift | None = None
    now: datetime | None = None
    open_states: dict[str, State] = {}
    finished = False
    for ev in events:
        t = datetime.fromisoformat(ev["time"])
        now = t if now is None or t > now else now
        typ = ev["type"]
        if typ == "shift_start":
            shift = Shift(
                machine_id=ev["machine_id"], shift_id=ev["shift_id"], product=ev["product"],
                start=datetime.fromisoformat(ev["start"]), end=datetime.fromisoformat(ev["end"]),
                planned_seconds=int(ev["planned_seconds"]), ideal_cycle_s=float(ev["ideal_cycle_s"]),
                active_cavities=int(ev["active_cavities"]), target_good=int(ev["target_good"]),
                breaks=[(datetime.fromisoformat(a), datetime.fromisoformat(b)) for a, b in ev.get("breaks", [])],
                source="live",
            )
            continue
        if shift is None:
            continue
        if typ == "state_start":
            st = State(ev["record_id"], t, t, ev["state"])
            open_states[ev["record_id"]] = st
            shift.states.append(st)
        elif typ == "state_end":
            st = open_states.pop(ev["record_id"], None)
            if st:
                st.end = t
        elif typ == "cycle":
            shift.cycles.append(Cycle(int(ev["cycle_no"]), t, float(ev["duration_s"]), int(ev["produced"])))
        elif typ == "message":
            shift.messages.append(Message(ev["record_id"], t, ev["text"]))
        elif typ == "note":
            shift.notes.append(Note(ev["record_id"], datetime.fromisoformat(ev["start"]),
                                    datetime.fromisoformat(ev["end"]), ev["comment"]))
        elif typ == "quality":
            shift.quality_scope = ev.get("scope", "whole_shift")
            shift.produced = int(ev["produced"])
            shift.rejected = int(ev["rejected"])
        elif typ == "shift_end":
            finished = True

    if shift is None or now is None:
        return None, None, False

    # незакрытые состояния тянутся до текущего момента
    for st in open_states.values():
        st.end = now

    if not finished:
        # плановое время «на сейчас» = прошедшее время смены минус прошедшая часть перерывов
        elapsed = (min(now, shift.end) - shift.start).total_seconds()
        brk = sum(max(0.0, (min(b1, now) - b0).total_seconds()) for b0, b1 in shift.breaks if b0 < now)
        shift.planned_seconds = max(1, int(elapsed - brk))
        shift.end = max(now, shift.start)
    return shift, now, finished
