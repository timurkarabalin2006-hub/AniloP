"""Anilop · OEE термопластавтоматов — API.

Запуск:  python -m uvicorn backend.main:app --reload --port 8000
"""
from __future__ import annotations

import io
import os
import subprocess
import sys
import uuid
import zipfile
from pathlib import Path

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import assistant, live, llm, reports
from .auth import AuthUser, LoginRequest, auth_required, authenticate, create_token, get_optional_user, require_master
from .classifier import CATEGORIES, classify, get_model, retrain
from .data_loader import Shift, load_all
from .oee import compute, minutes_by_reason
from .storage import Storage

load_dotenv()
ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.getenv("DATA_DIR", ROOT / "data" / "kdr"))
UPLOAD_DIR = DATA_DIR / "uploads"
FRONT = ROOT / "frontend"
DB = Storage(Path(os.getenv("DB_PATH", ROOT / "data" / "anilop.db")), database_url=os.getenv("DATABASE_URL"))
TRAIN = ROOT / "data" / "train_reasons.csv"
MODEL = get_model(TRAIN)

app = FastAPI(title="Anilop OEE", version="1.0")
_shifts: dict[str, Shift] = {}


def reload_data() -> None:
    global _shifts
    _shifts = load_all(DATA_DIR)


reload_data()


def _feedback() -> list[dict]:
    """Решения мастеров вместе с исходными текстами — для обучения и для примеров языковой модели."""
    out = []
    for d in DB.all_decisions():
        sh = _shifts.get(d["shift_key"])
        if not sh:
            continue
        st = next((s for s in compute(sh).stops if s.record_id == d["stop_id"]), None)
        if not st:
            continue
        msg = st.message["text"] if st.message else None
        note = st.note["comment"] if st.note else None
        msg_label = classify(msg, None, MODEL, use_llm=False, explain=False)["category"] if msg else None
        out.append({"message": msg, "note": note, "category": d["category"], "message_label": msg_label})
    return out


def _retrain() -> None:
    global MODEL
    MODEL = retrain(TRAIN, _feedback())
    DB.clear_predictions("local")


_retrain()


def _shift(key: str) -> Shift:
    if key not in _shifts:
        raise HTTPException(404, f"Смена {key} не найдена")
    return _shifts[key]


def _use_llm() -> bool:
    return llm.enabled()


def _engine() -> str:
    return f"llm:{llm.provider()}:{llm.model_name()}" if llm.enabled() else "local"


def _context(shift: Shift, stop: dict) -> dict:
    names = {"RUN": "работа", "STOP": "остановка", "BREAK": "перерыв", "NO_SIGNAL": "нет связи"}
    states = shift.states
    i = next((k for k, s in enumerate(states) if s.record_id == stop["record_id"]), None)
    before = after = None
    if i is not None:
        if i > 0:
            before = f"{names.get(states[i-1].state, states[i-1].state)} {states[i-1].seconds / 60:.0f} мин"
        if i + 1 < len(states):
            after = f"{names.get(states[i+1].state, states[i+1].state)} {states[i+1].seconds / 60:.0f} мин"
    return {"start": stop["start"], "end": stop["end"], "minutes": stop["minutes"],
            "product": shift.product, "machine_id": shift.machine_id, "before": before, "after": after}


def _predict(shift_key: str, stop: dict, cache: bool = True) -> dict:
    engine = _engine()
    if cache and (hit := DB.get_prediction(shift_key, stop["record_id"], engine)):
        return hit
    msg = stop["message"]["text"] if stop.get("message") else None
    note = stop["note"]["comment"] if stop.get("note") else None
    use = _use_llm()
    pred = classify(msg, note, MODEL, use_llm=use,
                    context=_context(_shifts[shift_key], stop) if use else None,
                    examples=_feedback() if use else None)
    if cache:
        DB.put_prediction(shift_key, stop["record_id"], engine, pred)
    return pred


def report(shift: Shift, cache: bool = True) -> dict:
    r = compute(shift).to_dict()
    decisions = DB.get_decisions(shift.key) if cache else {}
    for st in r["stops"]:
        st["model"] = _predict(shift.key, st, cache=cache)
        d = decisions.get(st["record_id"])
        st["decision"] = d
        st["final_category"] = d["category"] if d else st["model"]["category"]
        st["status"] = "подтверждено мастером" if d else ("требует проверки" if st["model"]["needs_review"] else "модель")
    r["minutes_by_reason"] = minutes_by_reason(r["stops"])
    r["llm_enabled"] = _use_llm()
    return r


# ------------------------------------------------------------------ API
@app.get("/api/health")
def health():
    return {"ok": True}


@app.post("/api/auth/login")
def auth_login(req: LoginRequest):
    user = authenticate(req.username, req.password)
    if not user:
        raise HTTPException(401, "Неверный логин или пароль")
    return {"access_token": create_token(user), "token_type": "bearer", "user": user.model_dump()}


@app.get("/api/auth/me")
def auth_me(user: AuthUser | None = Depends(get_optional_user)):
    return {"authenticated": user is not None, "auth_required": auth_required(),
            "user": user.model_dump() if user else None}


@app.get("/api/config")
def config():
    return {"categories": CATEGORIES, "llm_enabled": _use_llm(), "provider": llm.provider(),
            "model": llm.model_name(), "data_dir": str(DATA_DIR), "feedback": len(DB.all_decisions())}


@app.get("/api/shifts")
def list_shifts():
    out = []
    for s in sorted(_shifts.values(), key=lambda x: (x.start, x.machine_id)):
        r = compute(s)
        out.append({"key": s.key, "machine_id": s.machine_id, "shift_id": s.shift_id, "product": s.product,
                    "date": s.start.date().isoformat(), "source": s.source, "oee": r.oee,
                    "availability": r.availability, "performance": r.performance, "quality": r.quality,
                    "good": r.good, "target_good": r.target_good, "shortfall": r.shortfall,
                    "stop_min": r.stop_min, "coverage": r.data_coverage, "warnings": len(r.warnings)})
    return out


@app.get("/api/shifts/{machine_id}/{shift_id}")
def get_shift(machine_id: str, shift_id: str):
    return report(_shift(f"{machine_id}/{shift_id}"))


class Decision(BaseModel):
    category: str
    master: str | None = None
    comment: str | None = None


@app.post("/api/shifts/{machine_id}/{shift_id}/stops/{stop_id}/decision")
def decide(machine_id: str, shift_id: str, stop_id: str, d: Decision,
           user: AuthUser | None = Depends(require_master)):
    key = f"{machine_id}/{shift_id}"
    shift = _shift(key)
    if d.category not in CATEGORIES:
        raise HTTPException(400, f"Категория должна быть одной из: {', '.join(CATEGORIES)}")
    r = report(shift)
    stop = next((s for s in r["stops"] if s["record_id"] == stop_id), None)
    if not stop:
        raise HTTPException(404, f"Остановка {stop_id} не найдена")
    DB.save_decision(key, stop_id, d.category, stop["model"]["category"], d.master, d.comment)
    _retrain()  # модель сразу учится на решении мастера
    return report(shift)


@app.delete("/api/shifts/{machine_id}/{shift_id}/stops/{stop_id}/decision")
def undo_decision(machine_id: str, shift_id: str, stop_id: str,
                  user: AuthUser | None = Depends(require_master)):
    key = f"{machine_id}/{shift_id}"
    DB.delete_decision(key, stop_id)
    _retrain()
    return report(_shift(key))


@app.get("/api/shifts/{machine_id}/{shift_id}/stops/{stop_id}/history")
def history(machine_id: str, shift_id: str, stop_id: str):
    return DB.decision_history(f"{machine_id}/{shift_id}", stop_id)


@app.post("/api/shifts/{machine_id}/{shift_id}/stops/{stop_id}/reclassify")
def reclassify(machine_id: str, shift_id: str, stop_id: str,
               user: AuthUser | None = Depends(require_master)):
    """Повторно запросить модель (например, после добавления ключа LLM)."""
    key = f"{machine_id}/{shift_id}"
    r = compute(_shift(key)).to_dict()
    stop = next((s for s in r["stops"] if s["record_id"] == stop_id), None)
    if not stop:
        raise HTTPException(404, "Остановка не найдена")
    pred = _predict(key, stop, cache=False)
    DB.put_prediction(key, stop_id, _engine(), pred)
    return report(_shift(key))


def _peers(shift: Shift) -> dict | None:
    same = [compute(s).oee for s in _shifts.values() if s.machine_id == shift.machine_id]
    return {"avg_oee": sum(same) / len(same), "count": len(same)} if same else None


@app.get("/api/shifts/{machine_id}/{shift_id}/summary")
def shift_summary(machine_id: str, shift_id: str):
    """ИИ-сводка смены: итог, что съело выпуск, действия, что уточнить."""
    shift = _shift(f"{machine_id}/{shift_id}")
    r = report(shift)
    sig = "|".join(f"{s['record_id']}={s['final_category']}" for s in r["stops"])
    cache_id = f"_summary:{sig}"
    if llm.enabled() and (hit := DB.get_prediction(shift.key, cache_id, _engine())):
        return hit
    out = assistant.summary(r, _peers(shift))
    out["losses"] = assistant.losses(r)
    if llm.enabled() and out["engine"] != "правила":
        DB.put_prediction(shift.key, cache_id, _engine(), out)
    return out


def _fname(shift: Shift, ext: str) -> str:
    return f"OEE_{shift.machine_id}_{shift.shift_id}.{ext}"


@app.get("/api/shifts/{machine_id}/{shift_id}/report.html", response_class=HTMLResponse)
def report_html(machine_id: str, shift_id: str):
    """Отчёт смены для печати в браузере."""
    return reports.render_html(report(_shift(f"{machine_id}/{shift_id}")))


@app.get("/api/shifts/{machine_id}/{shift_id}/report.pdf")
def report_pdf(machine_id: str, shift_id: str):
    """Отчёт смены в PDF (Playwright, безголовый Chromium)."""
    shift = _shift(f"{machine_id}/{shift_id}")
    try:
        pdf = reports.render_pdf(report(shift))
    except reports.PdfUnavailable as e:
        raise HTTPException(503, str(e))
    return Response(pdf, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{_fname(shift, "pdf")}"'})


@app.get("/api/shifts/{machine_id}/{shift_id}/report.xlsx")
def report_xlsx(machine_id: str, shift_id: str):
    """Отчёт смены в Excel (openpyxl): итог, остановки, причины."""
    shift = _shift(f"{machine_id}/{shift_id}")
    data = reports.render_xlsx(report(shift))
    return Response(data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{_fname(shift, "xlsx")}"'})


class Question(BaseModel):
    question: str


@app.post("/api/shifts/{machine_id}/{shift_id}/ask")
def ask_ai(machine_id: str, shift_id: str, q: Question):
    """Свободный вопрос мастера по смене."""
    shift = _shift(f"{machine_id}/{shift_id}")
    if not q.question.strip():
        raise HTTPException(400, "Пустой вопрос")
    return assistant.ask(report(shift), q.question.strip()[:1000], _peers(shift))


@app.post("/api/import")
async def import_data(files: list[UploadFile] = File(...),
                      user: AuthUser | None = Depends(require_master)):
    """Загрузка новых данных: набор CSV (shifts.csv, states.csv, ...) или zip-архив с ними."""
    batch = UPLOAD_DIR / uuid.uuid4().hex[:8]
    batch.mkdir(parents=True, exist_ok=True)
    saved = []
    for f in files:
        raw = await f.read()
        name = Path(f.filename or "file").name
        if name.lower().endswith(".zip"):
            with zipfile.ZipFile(io.BytesIO(raw)) as z:
                for member in z.namelist():
                    if member.lower().endswith(".csv") and ".." not in member:
                        target = batch / Path(member).name
                        target.write_bytes(z.read(member))
                        saved.append(target.name)
        elif name.lower().endswith(".csv"):
            (batch / name).write_bytes(raw)
            saved.append(name)
    if "shifts.csv" not in saved:
        raise HTTPException(400, "Нужен как минимум shifts.csv (и states.csv, messages.csv, notes.csv, quality.csv)")
    before = set(_shifts)
    reload_data()
    return {"saved": saved, "new_shifts": sorted(set(_shifts) - before), "total": len(_shifts)}


# ------------------------------------------------------------------ эмулятор / онлайн
class EventBatch(BaseModel):
    events: list[dict]


_live_runs: dict[str, dict] = {}


@app.post("/api/live/events")
def live_events(run_id: str, batch: EventBatch):
    for ev in batch.events:
        DB.add_event(run_id, ev)
    meta = _live_runs.setdefault(run_id, {"run_id": run_id})
    meta["last_event"] = batch.events[-1]["time"] if batch.events else meta.get("last_event")
    return {"accepted": len(batch.events)}


class LiveStart(BaseModel):
    shift: str = "S01"
    speed: float = 120.0


@app.post("/api/live/start")
def live_start(p: LiveStart, user: AuthUser | None = Depends(require_master)):
    shift = next((s for s in _shifts.values() if s.shift_id == p.shift), None)
    if not shift:
        raise HTTPException(404, f"Смена {p.shift} не найдена")
    folder = DATA_DIR / shift.source
    run_id = f"{p.shift}-{uuid.uuid4().hex[:6]}"
    port = os.getenv("PORT", "8000")
    proc = subprocess.Popen([sys.executable, "-m", "emulator.tpa_emulator", "--data", str(folder),
                             "--shift", p.shift, "--speed", str(p.speed), "--run-id", run_id,
                             "--server", f"http://127.0.0.1:{port}"], cwd=str(ROOT))
    _live_runs[run_id] = {"run_id": run_id, "shift": p.shift, "speed": p.speed, "pid": proc.pid}
    return {"run_id": run_id}


@app.get("/api/live/{run_id}")
def live_state(run_id: str, after: int = 0):
    events = DB.events(run_id)
    shift, now, finished = live.build_shift(events)
    if shift is None:
        return {"run_id": run_id, "ready": False, "events": [], "last_id": 0}
    r = compute(shift).to_dict()
    for st in r["stops"]:
        msg = st["message"]["text"] if st.get("message") else None
        note = st["note"]["comment"] if st.get("note") else None
        st["model"] = classify(msg, note, MODEL, use_llm=False, explain=False)  # онлайн — быстрая локальная модель
        st["final_category"] = st["model"]["category"] if (msg or note) else "не определено"
    r["minutes_by_reason"] = minutes_by_reason(r["stops"])
    new = [e for e in events if e["id"] > after and e["type"] != "cycle"]
    return {"run_id": run_id, "ready": True, "finished": finished, "now": now.isoformat(),
            "event_count": len(events), "events": new[-50:], "last_id": events[-1]["id"], "report": r}


# ------------------------------------------------------------------ фронтенд
# React-приложение (frontend/, Vite) собирается в frontend/dist и отдаётся этим же сервером.
FRONT_DIST = FRONT / "dist"
if (FRONT_DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=FRONT_DIST / "assets"), name="assets")

_NO_BUILD = """<!doctype html><meta charset=utf-8><title>AniloP</title>
<body style="font-family:system-ui;padding:40px;max-width:640px">
<h1>Интерфейс не собран</h1><p>Выполните в папке <code>frontend</code>:</p>
<pre>npm install
npm run build</pre><p>и обновите страницу. API работает: <a href="/docs">/docs</a>.</p>"""


def _spa() -> FileResponse | HTMLResponse:
    built = FRONT_DIST / "index.html"
    return FileResponse(built) if built.is_file() else HTMLResponse(_NO_BUILD, status_code=503)


@app.get("/", include_in_schema=False)
def index():
    return _spa()


@app.get("/live", include_in_schema=False)
def live_page():
    return _spa()
