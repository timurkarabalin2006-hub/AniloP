"""Модель причин остановок на CatBoost и объяснение решения через SHAP.

Текст превращается в мешок признаков (слова и грубые основы слов), CatBoost обучается
на data/train_reasons.csv. Интерфейс совпадает с NaiveBayes из classifier.py:
predict_proba(text) -> {метка: вероятность}, плюс explain(text) -> вклад слов в решение.

SHAP-значения считаются библиотекой shap (TreeExplainer) по обученным деревьям CatBoost.
По умолчанию используются встроенные SHAP-значения CatBoost; библиотека shap включается USE_SHAP_LIB=1.
"""

from __future__ import annotations

import os
import re
from collections import Counter

import numpy as np

NO_INFO = "нет_информации"


# служебные слова не несут причины и только шумят в объяснении
STOP = set(
    """и в во на с со по к ко у о об от до из за для при без над под не ни а но же ли бы то это
был была были было после потом снова еще уже все всё весь его ее их мы он она они там тут""".split()
)


def _words(text: str) -> list[str]:
    return [w for w in re.findall(r"[а-яa-z0-9]+", text.lower().replace("ё", "е")) if w not in STOP]


def _feats(text: str) -> list[tuple[str, str]]:
    """Признаки текста: (имя признака, слово, к которому он относится)."""
    out = []
    for w in _words(text):
        out.append((f"w:{w}", w))
        if len(w) > 4:
            out.append((f"s:{w[:5]}", w))
    return out


class CatBoostReasons:
    engine = "local-catboost"

    def __init__(self, iterations: int = 500, depth: int = 3, seed: int = 7):
        self.params = dict(
            iterations=iterations,
            depth=depth,
            learning_rate=0.1,
            loss_function="MultiClass",
            random_seed=seed,
            verbose=False,
            allow_writing_files=False,
            thread_count=1,
        )
        self.vocab: dict[str, int] = {}
        self.labels: list[str] = []
        self.model = None
        self._explainer = None

    # ------------------------------------------------------------ обучение
    def _vec(self, text: str) -> np.ndarray:
        x = np.zeros(len(self.vocab), dtype=np.float32)
        for f, _ in _feats(text):
            i = self.vocab.get(f)
            if i is not None:
                x[i] = 1.0
        return x

    def fit(self, texts: list[str], labels: list[str]) -> "CatBoostReasons":
        from catboost import CatBoostClassifier

        df = Counter(f for t in texts for f in {f for f, _ in _feats(t)})
        self.vocab = {f: i for i, f in enumerate(sorted(df))}
        X = np.stack([self._vec(t) for t in texts])
        self.model = CatBoostClassifier(**self.params)
        self.model.fit(X, labels)
        self.labels = [str(c) for c in self.model.classes_]
        self._explainer = None
        return self

    # ------------------------------------------------------------ предсказание
    def predict_proba(self, text: str) -> dict[str, float]:
        x = self._vec(text)
        if not x.any():  # ни одного знакомого слова — причину по тексту не определить
            return {y: (1.0 if y == NO_INFO else 0.0) for y in self.labels}
        p = self.model.predict_proba(x.reshape(1, -1))[0]
        return {y: float(v) for y, v in zip(self.labels, p)}

    # ------------------------------------------------------------ SHAP
    def _shap(self, x: np.ndarray) -> np.ndarray:
        """SHAP-значения формы (признаки, классы)."""
        # Библиотека shap содержит нативный модуль, который на части Windows-машин падает
        # и роняет весь процесс. Поэтому по умолчанию берём встроенные SHAP-значения CatBoost
        # (те же значения Шепли для деревьев); shap включается явно: USE_SHAP_LIB=1.
        try:
            if os.environ.get("USE_SHAP_LIB") != "1":
                raise RuntimeError("builtin")
            import shap

            if self._explainer is None:
                self._explainer = shap.TreeExplainer(self.model)
            sv = self._explainer.shap_values(x.reshape(1, -1))
            arr = np.asarray(sv)
            if isinstance(sv, list):  # старый формат: список по классам
                arr = np.stack([np.asarray(s)[0] for s in sv], axis=-1)
            elif arr.ndim == 3:  # (1, признаки, классы)
                arr = arr[0]
            return arr
        except Exception:
            from catboost import Pool

            raw = self.model.get_feature_importance(Pool(x.reshape(1, -1)), type="ShapValues")
            return np.asarray(raw)[0, :, :-1].T  # (классы, признаки+1) -> (признаки, классы)

    def explain(self, text: str, label: str | None = None, top: int = 5) -> list[dict]:
        """Слова, которые сильнее всего повлияли на выбранную категорию (по SHAP)."""
        if not text or self.model is None:
            return []
        x = self._vec(text)
        if not x.any():
            return []
        if label is None or label not in self.labels:
            p = self.predict_proba(text)
            label = max(p, key=p.get)
        k = self.labels.index(label)
        sv = self._shap(x)[:, k]
        by_word: dict[str, float] = {}
        for f, w in _feats(text):
            i = self.vocab.get(f)
            if i is not None:
                by_word[w] = by_word.get(w, 0.0) + float(sv[i])
        items = sorted(by_word.items(), key=lambda kv: abs(kv[1]), reverse=True)[:top]
        return [{"token": w, "weight": round(v, 3)} for w, v in items if abs(v) > 1e-4]
