"""Загрузка CSV кейса KDR в типизированные структуры.

Формат: UTF-8 с BOM, запятая, время ISO 8601 с +05:00.
Интервалы [start, end) — начало включается, конец нет.
Таблицы соединяются по (machine_id, shift_id).
"""

from __future__ import annotations

import csv
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

TABLES = ("shifts", "planned_breaks", "states", "messages", "notes", "quality", "cycles")


def _dt(s: str) -> datetime:
    return datetime.fromisoformat(s.strip())


@dataclass
class State:
    record_id: str
    start: datetime
    end: datetime
    state: str  # RUN | STOP | BREAK | NO_SIGNAL

    @property
    def seconds(self) -> float:
        return (self.end - self.start).total_seconds()


@dataclass
class Message:
    record_id: str
    time: datetime
    text: str


@dataclass
class Note:
    record_id: str
    start: datetime
    end: datetime
    comment: str


@dataclass
class Cycle:
    cycle_no: int
    end: datetime
    duration_s: float
    produced: int


@dataclass
class Shift:
    machine_id: str
    shift_id: str
    product: str
    start: datetime
    end: datetime
    planned_seconds: int
    ideal_cycle_s: float
    active_cavities: int
    target_good: int
    breaks: list[tuple[datetime, datetime]] = field(default_factory=list)
    states: list[State] = field(default_factory=list)
    messages: list[Message] = field(default_factory=list)
    notes: list[Note] = field(default_factory=list)
    cycles: list[Cycle] = field(default_factory=list)
    quality_scope: str | None = None
    produced: int | None = None
    rejected: int | None = None
    source: str = ""

    @property
    def key(self) -> str:
        return f"{self.machine_id}/{self.shift_id}"


def _read(path: Path) -> list[dict]:
    if not path.exists():
        return []
    with path.open(encoding="utf-8-sig", newline="") as f:
        return [{k.strip(): (v or "").strip() for k, v in row.items()} for row in csv.DictReader(f)]


def load_folder(folder: Path, source: str = "") -> dict[str, Shift]:
    """Читает один набор CSV (папку с shifts.csv, states.csv, ...)."""
    rows = {t: _read(folder / f"{t}.csv") for t in TABLES}
    shifts: dict[str, Shift] = {}
    for r in rows["shifts"]:
        s = Shift(
            machine_id=r["machine_id"],
            shift_id=r["shift_id"],
            product=r["product"],
            start=_dt(r["start"]),
            end=_dt(r["end"]),
            planned_seconds=int(float(r["planned_seconds"])),
            ideal_cycle_s=float(r["ideal_cycle_s"]),
            active_cavities=int(float(r["active_cavities"])),
            target_good=int(float(r["target_good"])),
            source=source,
        )
        shifts[s.key] = s

    def get(r: dict) -> Shift | None:
        return shifts.get(f"{r['machine_id']}/{r['shift_id']}")

    for r in rows["planned_breaks"]:
        if s := get(r):
            s.breaks.append((_dt(r["start"]), _dt(r["end"])))
    for r in rows["states"]:
        if s := get(r):
            s.states.append(State(r["record_id"], _dt(r["start"]), _dt(r["end"]), r["state"].upper()))
    for r in rows["messages"]:
        if s := get(r):
            s.messages.append(Message(r["record_id"], _dt(r["time"]), r["message"]))
    for r in rows["notes"]:
        if s := get(r):
            s.notes.append(Note(r["record_id"], _dt(r["start"]), _dt(r["end"]), r["comment"]))
    for r in rows["quality"]:
        if s := get(r):
            s.quality_scope = r.get("scope") or "whole_shift"
            s.produced = int(float(r["produced"]))
            s.rejected = int(float(r["rejected"]))
    for r in rows["cycles"]:
        if s := get(r):
            s.cycles.append(
                Cycle(int(r["cycle_no"]), _dt(r["end"]), float(r["duration_s"]), int(float(r["produced"])))
            )

    for s in shifts.values():
        s.states.sort(key=lambda x: x.start)
        s.messages.sort(key=lambda x: x.time)
        s.notes.sort(key=lambda x: x.start)
        s.cycles.sort(key=lambda x: x.cycle_no)
    return shifts


def load_all(root: Path) -> dict[str, Shift]:
    """Ищет все папки, где лежит shifts.csv (basic/S01, advanced, загруженные)."""
    result: dict[str, Shift] = {}
    for shifts_csv in sorted(root.rglob("shifts.csv")):
        folder = shifts_csv.parent
        result.update(load_folder(folder, source=str(folder.relative_to(root))))
    return result
