"""Проверка точности определения причин на фразах, которых нет в обучающей выборке.

    python -m backend.evaluate

Набор data/eval_reasons.csv написан отдельно от обучающего: другие формулировки,
синонимы, противоречия станка и мастера.
"""

from __future__ import annotations

import csv
from pathlib import Path

from .classifier import NaiveBayes, _train_rows, classify, classify_local, get_model

ROOT = Path(__file__).resolve().parent.parent


def evaluate(path: Path = ROOT / "data" / "eval_reasons.csv") -> dict:
    model = get_model(ROOT / "data" / "train_reasons.csv")
    rows = list(csv.DictReader(path.open(encoding="utf-8-sig")))
    res = {"local": 0, "n": len(rows), "errors": []}
    for r in rows:
        loc = classify(r["message"] or None, r["note"] or None, model)
        res["local"] += loc["category"] == r["label"]
        if loc["category"] != r["label"]:
            res["errors"].append((r["note"], r["label"], loc["category"], loc["engine"]))
    return res


def compare(path: Path = ROOT / "data" / "eval_reasons.csv") -> dict[str, int]:
    """Точность каждой локальной модели по отдельности и ансамбля."""
    from .classifier import Ensemble
    from .ml_catboost import CatBoostReasons

    texts, labels = _train_rows(ROOT / "data" / "train_reasons.csv")
    nb = NaiveBayes().fit(texts, labels)
    cb = CatBoostReasons().fit(texts, labels)
    rows = list(csv.DictReader(path.open(encoding="utf-8-sig")))
    out = {}
    for name, m in (("Наивный Байес", nb), ("CatBoost", cb), ("Ансамбль CatBoost + Байес", Ensemble(nb, cb))):
        out[name] = sum(
            classify_local(r["message"] or None, r["note"] or None, m, explain=False)["category"]
            == r["label"]
            for r in rows
        )
    return out


def main() -> None:
    r = evaluate()
    print(f"Фраз в проверке: {r['n']}")
    try:
        for name, ok in compare().items():
            print(f"  {name}: {ok}/{r['n']} = {ok / r['n']:.0%}")
    except ImportError:
        pass
    print(f"Локальная модель (рабочая): {r['local']}/{r['n']} = {r['local'] / r['n']:.0%}")
    for note, want, got, eng in r["errors"]:
        print(f"  ✗ [{eng}] «{note}»: ожидалось {want}, получено {got}")


if __name__ == "__main__":
    main()
