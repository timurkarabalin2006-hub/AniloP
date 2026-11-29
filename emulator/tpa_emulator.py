"""Эмулятор одного ТПА.

Воспроизводит смену из CSV в ускоренном времени и передаёт в OEE-систему события
работы, остановок и выпуска в порядке их возникновения (HTTP POST /api/live/events).

Запуск (сервер должен быть запущен):
    python -m emulator.tpa_emulator --shift S01 --speed 120
    python -m emulator.tpa_emulator --shift S02 --data data/kdr/advanced --speed 300

--speed 120 — смена 8 часов проходит за 4 минуты.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.request
import uuid
from datetime import datetime
from pathlib import Path

for _st in (sys.stdout, sys.stderr):
    try:
        _st.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.data_loader import load_folder  # noqa: E402


def build_events(shift) -> list[dict]:
    base = {"machine_id": shift.machine_id, "shift_id": shift.shift_id}
    ev: list[tuple[datetime, int, dict]] = []
    # порядок при одинаковом времени: старт смены → конец состояния → начало состояния → прочее
    ev.append(
        (
            shift.start,
            0,
            {
                **base,
                "type": "shift_start",
                "product": shift.product,
                "start": shift.start.isoformat(),
                "end": shift.end.isoformat(),
                "planned_seconds": shift.planned_seconds,
                "ideal_cycle_s": shift.ideal_cycle_s,
                "active_cavities": shift.active_cavities,
                "target_good": shift.target_good,
                "breaks": [[a.isoformat(), b.isoformat()] for a, b in shift.breaks],
            },
        )
    )
    for st in shift.states:
        ev.append(
            (st.start, 2, {**base, "type": "state_start", "record_id": st.record_id, "state": st.state})
        )
        ev.append((st.end, 1, {**base, "type": "state_end", "record_id": st.record_id, "state": st.state}))
    for c in shift.cycles:
        ev.append(
            (
                c.end,
                3,
                {
                    **base,
                    "type": "cycle",
                    "cycle_no": c.cycle_no,
                    "duration_s": c.duration_s,
                    "produced": c.produced,
                },
            )
        )
    for m in shift.messages:
        ev.append((m.time, 3, {**base, "type": "message", "record_id": m.record_id, "text": m.text}))
    for n in shift.notes:  # мастер записывает заметку по факту, в конце наблюдения
        ev.append(
            (
                n.end,
                4,
                {
                    **base,
                    "type": "note",
                    "record_id": n.record_id,
                    "start": n.start.isoformat(),
                    "end": n.end.isoformat(),
                    "comment": n.comment,
                },
            )
        )
    if shift.produced is not None:  # сводка ОТК приходит в конце смены
        ev.append(
            (
                shift.end,
                5,
                {
                    **base,
                    "type": "quality",
                    "scope": shift.quality_scope,
                    "produced": shift.produced,
                    "rejected": shift.rejected,
                },
            )
        )
    ev.append((shift.end, 6, {**base, "type": "shift_end"}))
    ev.sort(key=lambda x: (x[0], x[1]))
    for t, _, e in ev:
        e["time"] = t.isoformat()
    return [e for _, _, e in ev]


def post(url: str, payload: dict) -> None:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as r:
        r.read()


def main() -> None:
    ap = argparse.ArgumentParser(description="Эмулятор ТПА: воспроизводит смену и шлёт события в OEE-систему")
    ap.add_argument("--data", default=str(ROOT / "data" / "kdr" / "basic" / "S01"), help="папка с CSV смены")
    ap.add_argument("--shift", default="S01", help="shift_id")
    ap.add_argument("--speed", type=float, default=120.0, help="ускорение времени (120 = 8 ч за 4 мин)")
    ap.add_argument("--server", default="http://127.0.0.1:8000", help="адрес OEE-системы")
    ap.add_argument("--run-id", default=None)
    a = ap.parse_args()

    shifts = [s for s in load_folder(Path(a.data)).values() if s.shift_id == a.shift]
    if not shifts:
        sys.exit(f"Смена {a.shift} не найдена в {a.data}")
    shift = shifts[0]
    run_id = a.run_id or f"{shift.shift_id}-{uuid.uuid4().hex[:6]}"
    url = f"{a.server}/api/live/events?run_id={run_id}"
    events = build_events(shift)
    print(
        f"ТПА {shift.machine_id}, смена {shift.shift_id}: {len(events)} событий, ускорение x{a.speed:g}, run_id={run_id}"
    )

    t0 = datetime.fromisoformat(events[0]["time"])
    wall0 = time.monotonic()
    batch: list[dict] = []
    for e in events:
        due = (datetime.fromisoformat(e["time"]) - t0).total_seconds() / a.speed
        wait = due - (time.monotonic() - wall0)
        if wait > 0.05 and batch:
            post(url, {"events": batch})
            batch = []
            wait = due - (time.monotonic() - wall0)
        if wait > 0:
            time.sleep(wait)
        batch.append(e)
        if e["type"] not in ("cycle",):
            print(
                f"  {e['time'][11:19]}  {e['type']:<12} {e.get('state') or e.get('text') or e.get('comment') or ''}"
            )
    if batch:
        post(url, {"events": batch})
    print("Смена воспроизведена.")


if __name__ == "__main__":
    main()
