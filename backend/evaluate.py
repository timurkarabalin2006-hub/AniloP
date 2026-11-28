"""Проверка точности определения причин на фразах, которых нет в обучающей выборке.

    python -m backend.evaluate          — локальная модель
    python -m backend.evaluate --llm    — также языковая модель (нужен ключ в .env)

Набор data/eval_reasons.csv написан отдельно от обучающего: другие формулировки,
синонимы, противоречия станка и мастера.
"""
from __future__ import annotations

import argparse
import csv
from pathlib import Path

from dotenv import load_dotenv

from . import llm
from .classifier import classify, get_model

ROOT = Path(__file__).resolve().parent.parent


def evaluate(use_llm: bool = False, path: Path = ROOT / "data" / "eval_reasons.csv") -> dict:
    model = get_model(ROOT / "data" / "train_reasons.csv")
    rows = list(csv.DictReader(path.open(encoding="utf-8-sig")))
    res = {"local": 0, "llm": 0, "n": len(rows), "errors": []}
    for r in rows:
        loc = classify(r["message"] or None, r["note"] or None, model, use_llm=False)
        res["local"] += loc["category"] == r["label"]
        if use_llm:
            out = classify(r["message"] or None, r["note"] or None, model, use_llm=True)
            ok = out["category"] == r["label"]
            res["llm"] += ok
            if not ok:
                res["errors"].append((r["note"], r["label"], out["category"], out["engine"]))
        elif loc["category"] != r["label"]:
            res["errors"].append((r["note"], r["label"], loc["category"], "local"))
    return res


def main() -> None:
    load_dotenv(ROOT / ".env")
    ap = argparse.ArgumentParser()
    ap.add_argument("--llm", action="store_true")
    a = ap.parse_args()
    if a.llm and not llm.enabled():
        raise SystemExit("Нет ключа: добавьте ANTHROPIC_API_KEY или OPENAI_API_KEY в .env")
    r = evaluate(a.llm)
    print(f"Фраз в проверке: {r['n']}")
    print(f"Локальная модель: {r['local']}/{r['n']} = {r['local'] / r['n']:.0%}")
    if a.llm:
        print(f"Языковая модель ({llm.provider()}:{llm.model_name()}): {r['llm']}/{r['n']} = {r['llm'] / r['n']:.0%}")
    for note, want, got, eng in r["errors"]:
        print(f"  ✗ [{eng}] «{note}»: ожидалось {want}, получено {got}")


if __name__ == "__main__":
    main()
