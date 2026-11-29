"""Anilop · ML-сервис (Python / FastAPI).

Основной API — NestJS (папка api/). Этот сервис отвечает только за ИИ:
  POST /classify  — причина остановки по сообщению станка и заметке мастера (+ evidence)
  POST /retrain   — дообучение локальной модели на решениях мастеров
  POST /summary   — ИИ-сводка смены по готовому отчёту
  POST /ask       — вопрос мастера по смене
  POST /emulate   — запуск эмулятора ТПА (шлёт события в NestJS)

Запуск:  python -m uvicorn backend.ml_service:app --port 8001
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from . import assistant, llm
from .classifier import CATEGORIES, classify, get_model, retrain
from .data_loader import load_all

load_dotenv()
ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.getenv("DATA_DIR", ROOT / "data" / "kdr"))
TRAIN = ROOT / "data" / "train_reasons.csv"
MODEL = get_model(TRAIN)

app = FastAPI(title="Anilop ML", version="2.0")


def engine() -> str:
    """Идентификатор модели для кэша предсказаний в основном API."""
    return f"llm:{llm.provider()}:{llm.model_name()}" if llm.enabled() else "local"


@app.get("/health")
def health():
    return {"ok": True}


@app.get("/config")
def config():
    return {
        "categories": CATEGORIES,
        "llm_enabled": llm.enabled(),
        "provider": llm.provider(),
        "model": llm.model_name(),
        "engine": engine(),
    }


class ClassifyIn(BaseModel):
    message: str | None = None
    note: str | None = None
    message_id: str | None = None
    note_id: str | None = None
    context: dict | None = None
    examples: list[dict] | None = None
    use_llm: bool = True
    explain: bool = True  # SHAP по CatBoost; в онлайне выключается ради скорости


@app.post("/classify")
def classify_stop(p: ClassifyIn):
    use = p.use_llm and llm.enabled()
    pred = classify(
        p.message,
        p.note,
        MODEL,
        use_llm=use,
        context=p.context if use else None,
        examples=p.examples if use else None,
        explain=p.explain,
        message_id=p.message_id,
        note_id=p.note_id,
    )
    return {**pred, "engine_key": engine() if use else "local"}


class RetrainIn(BaseModel):
    decisions: list[dict]  # [{message, note, category}]


@app.post("/retrain")
def retrain_model(p: RetrainIn):
    """Пересобирает локальную модель: базовая выборка + решения мастеров."""
    global MODEL
    feedback = []
    for d in p.decisions:
        msg = d.get("message")
        # метка сообщения по базовой модели: сообщение учим, только если мастер с ним согласен
        msg_label = classify(msg, None, MODEL, use_llm=False, explain=False)["category"] if msg else None
        feedback.append({**d, "message_label": msg_label})
    MODEL = retrain(TRAIN, feedback)
    return {"ok": True, "decisions": len(feedback)}


class SummaryIn(BaseModel):
    report: dict
    peers: dict | None = None


@app.post("/summary")
def shift_summary(p: SummaryIn):
    out = assistant.summary(p.report, p.peers)
    out["losses"] = assistant.losses(p.report)
    return out


class AskIn(BaseModel):
    report: dict
    question: str
    peers: dict | None = None


@app.post("/ask")
def ask_ai(p: AskIn):
    if not p.question.strip():
        raise HTTPException(400, "Пустой вопрос")
    return assistant.ask(p.report, p.question.strip()[:1000], p.peers)


class EmulateIn(BaseModel):
    shift: str = "S01"
    speed: float = 120.0
    run_id: str
    server: str  # адрес основного API, куда эмулятор шлёт события


@app.post("/emulate")
def emulate(p: EmulateIn):
    shift = next((s for s in load_all(DATA_DIR).values() if s.shift_id == p.shift), None)
    if not shift:
        raise HTTPException(404, f"Смена {p.shift} не найдена")
    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "emulator.tpa_emulator",
            "--data",
            str(DATA_DIR / shift.source),
            "--shift",
            p.shift,
            "--speed",
            str(p.speed),
            "--run-id",
            p.run_id,
            "--server",
            p.server,
        ],
        cwd=str(ROOT),
    )
    return {"run_id": p.run_id, "pid": proc.pid}
