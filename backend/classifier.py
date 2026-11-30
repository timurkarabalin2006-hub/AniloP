"""Определение вероятной причины остановки по сообщению станка и заметке мастера.

Обученная локальная модель (без интернета и без ключей): ансамбль CatBoost (мешок слов)
и мультиномиального наивного Байеса (слова и символьные n-граммы), обучается при старте
на data/train_reasons.csv и дообучается на решениях мастеров. Вклад слов в решение объясняется
через SHAP (см. ml_catboost.py). Каждую запись (сообщение, заметку) классифицирует отдельно,
затем сводит результаты. Если CatBoost не установлен, работает один наивный Байес.

Если сообщение и заметка указывают на разные причины, решение помечается как противоречие
и мастеру предлагается уточнить причину.
"""

from __future__ import annotations

import csv
import math
import os
import re
from collections import Counter, defaultdict
from pathlib import Path

CATEGORIES = ["поломка", "переналадка", "ожидание сырья", "иное"]
NO_INFO = "нет_информации"


_WORD = re.compile(r"[а-яёa-z0-9]+", re.IGNORECASE)


def _norm(word: str) -> str:
    """Нормализация слова: нижний регистр, ё → е."""
    return word.lower().replace("ё", "е")


def _word_feats(w: str) -> list[str]:
    """Признаки одного слова для наивного Байеса: слово, грубая основа, символьные 4-граммы."""
    feats = [f"w:{w}"]
    if len(w) > 5:
        feats.append(f"s:{w[:5]}")  # грубый стемминг
    p = f" {w} "
    feats += [f"c:{p[i : i + 4]}" for i in range(len(p) - 3)]
    return feats


def _tokens(text: str) -> list[str]:
    """Признаки текста для наивного Байеса (порядок: слова, основы, n-граммы)."""
    words = [_norm(m.group()) for m in _WORD.finditer(text)]
    feats = [f"w:{w}" for w in words]
    feats += [f"s:{w[:5]}" for w in words if len(w) > 5]
    for w in words:
        p = f" {w} "
        feats += [f"c:{p[i : i + 4]}" for i in range(len(p) - 3)]
    return feats


class NaiveBayes:
    def __init__(self, alpha: float = 0.5):
        self.alpha = alpha
        self.labels: list[str] = []
        self.prior: dict[str, float] = {}
        self.counts: dict[str, Counter] = {}
        self.total: dict[str, int] = {}
        self.vocab: set[str] = set()

    def fit(self, texts: list[str], labels: list[str]) -> "NaiveBayes":
        by = defaultdict(Counter)
        n = Counter(labels)
        for t, y in zip(texts, labels):
            f = _tokens(t)
            by[y].update(f)
            self.vocab.update(f)
        self.labels = sorted(n)
        self.prior = {y: math.log(n[y] / len(labels)) for y in self.labels}
        self.counts = dict(by)
        self.total = {y: sum(by[y].values()) for y in self.labels}
        return self

    def predict_proba(self, text: str) -> dict[str, float]:
        f = [x for x in _tokens(text) if x in self.vocab]
        if not f:
            return {y: (1.0 if y == NO_INFO else 0.0) for y in self.labels}
        V = len(self.vocab)
        logp = {}
        for y in self.labels:
            lp = self.prior[y]
            for x in f:
                lp += math.log((self.counts[y][x] + self.alpha) / (self.total[y] + self.alpha * V))
            logp[y] = lp
        m = max(logp.values())
        exp = {y: math.exp(v - m) for y, v in logp.items()}
        z = sum(exp.values())
        return {y: v / z for y, v in exp.items()}

    def _logp(self, y: str, x: str) -> float:
        return math.log((self.counts[y][x] + self.alpha) / (self.total[y] + self.alpha * len(self.vocab)))

    def word_score(self, word: str, y: str) -> float:
        """Насколько слово тянет к метке y сильнее, чем к любой другой (сумма лог-отношений)."""
        others = [o for o in self.labels if o != y]
        if y not in self.labels or not others:
            return 0.0
        return sum(
            self._logp(y, x) - max(self._logp(o, x) for o in others)
            for x in _word_feats(_norm(word))
            if x in self.vocab
        )


NaiveBayes.engine = "local-naive-bayes"


# ---------------------------------------------------------------- основание вывода (evidence)
# Служебные и общие слова журналов не годятся как основание: мастеру они ничего не объясняют.
_STOPWORDS = {
    "и",
    "в",
    "во",
    "на",
    "по",
    "к",
    "ко",
    "с",
    "со",
    "о",
    "об",
    "от",
    "до",
    "из",
    "за",
    "для",
    "не",
    "ни",
    "но",
    "а",
    "же",
    "ли",
    "бы",
    "что",
    "как",
    "так",
    "уже",
    "только",
    "после",
    "при",
    "без",
    "под",
    "над",
    "это",
    "его",
    "ее",
    "их",
    "был",
    "была",
    "были",
    "было",
    "зафиксировано",
    "зафиксирован",
    "сработала",
    "сработал",
    "выбран",
    "первый",
    "просьбе",
    "конца",
    "концу",
    "проверки",
    "запустились",
}


def _word_scores(model, text: str, label: str, shap: bool) -> dict[str, float]:
    """Вклад каждого слова текста в метку label.

    С SHAP (CatBoost) — значения Шепли по словам; иначе — лог-отношения наивного Байеса.
    """
    if shap and hasattr(model, "explain"):
        try:
            return {t["token"]: t["weight"] for t in model.explain(text, label, top=20)}
        except Exception:
            pass  # SHAP не посчитался — ниже запасной вариант на Байесе
    nb = model if isinstance(model, NaiveBayes) else getattr(model, "nb", None)
    if nb is None:
        return {}
    return {_norm(m.group()): nb.word_score(m.group(), label) for m in _WORD.finditer(text)}


def key_phrases(text: str, scores: dict[str, float], k: int = 2) -> list[str]:
    """Фрагменты исходного текста, сильнее всего повлиявшие на вывод.

    Берутся k слов с наибольшим положительным вкладом; соседние слова склеиваются в одну фразу.
    Возвращаются точные подстроки записи, чтобы интерфейс мог их подсветить.
    """
    words = list(_WORD.finditer(text))
    scored = [
        (scores.get(_norm(m.group()), 0.0), i)
        for i, m in enumerate(words)
        if len(m.group()) >= 3 and _norm(m.group()) not in _STOPWORDS
    ]
    top = sorted(i for s, i in sorted(scored, reverse=True)[:k] if s > 0)

    def joined(a: int, b: int) -> bool:
        """Слова a и b стоят рядом и разделены только пробелом (не точкой или запятой)."""
        return b == a + 1 and not text[words[a].end() : words[b].start()].strip()

    phrases: list[str] = []
    run: list[int] = []
    for i in top + [None]:
        if run and (i is None or not joined(run[-1], i)):
            phrases.append(text[words[run[0]].start() : words[run[-1]].end()])
            run = []
        if i is not None:
            run.append(i)
    return phrases


_WHO = {"message": "Станок", "note": "Мастер"}


def _evidence(model, texts: dict[str, str], ids: dict[str, str | None], src: dict, shap: bool) -> list[dict]:
    """Основание вывода по каждой записи: её record_id, метка и ключевые фразы из текста."""
    out = []
    for k in ("message", "note"):
        if k not in src:
            continue
        label = src[k][0]
        quotes = key_phrases(texts[k], _word_scores(model, texts[k], label, shap))
        out.append({"source": k, "record_id": ids.get(k), "label": label, "quotes": quotes})
    return out


def _cite(ev: dict) -> str:
    """«Станок (S01-A0): «падение давления» → поломка» — ссылка на запись для объяснения."""
    ref = f" ({ev['record_id']})" if ev.get("record_id") else ""
    quotes = ", ".join(f"«{q}»" for q in ev["quotes"])
    verdict = "причину не называет" if ev["label"] == NO_INFO else f"→ {ev['label']}"
    return (
        f"{_WHO[ev['source']]}{ref}: {quotes} {verdict}" if quotes else f"{_WHO[ev['source']]}{ref} {verdict}"
    )


class Ensemble:
    """Среднее вероятностей CatBoost и наивного Байеса; объяснение — SHAP по CatBoost.

    На отложенной выборке (data/eval_reasons.csv) ансамбль точнее каждой модели по отдельности:
    см. python -m backend.evaluate.
    """

    engine = "local-catboost+nb"

    def __init__(self, nb: NaiveBayes, cb):
        self.nb, self.cb = nb, cb
        self.labels = nb.labels

    def predict_proba(self, text: str) -> dict[str, float]:
        a, b = self.nb.predict_proba(text), self.cb.predict_proba(text)
        return {y: (a.get(y, 0.0) + b.get(y, 0.0)) / 2 for y in self.labels}

    def explain(self, text: str, label: str | None = None, top: int = 5) -> list[dict]:
        return self.cb.explain(text, label, top)


def _build(texts: list[str], labels: list[str]):
    nb = NaiveBayes().fit(texts, labels)
    kind = os.getenv("LOCAL_MODEL", "ensemble").lower()
    if kind in ("nb", "naive-bayes"):
        return nb
    try:
        from .ml_catboost import CatBoostReasons

        cb = CatBoostReasons().fit(texts, labels)
    except Exception:  # CatBoost не установлен или не обучился — работаем на одном Байесе
        return nb
    return cb if kind == "catboost" else Ensemble(nb, cb)


_MODEL = None


def _train_rows(train_path: Path) -> tuple[list[str], list[str]]:
    with train_path.open(encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    return [r["text"] for r in rows], [r["label"] for r in rows]


def get_model(train_path: Path):
    global _MODEL
    if _MODEL is None:
        _MODEL = _build(*_train_rows(train_path))
    return _MODEL


def explain_tokens(model, message: str | None, note: str | None, by_source: dict) -> dict:
    """Слова сообщения и заметки, повлиявшие на решение (SHAP), для показа мастеру."""
    if not hasattr(model, "explain"):
        return {}
    out = {}
    for key, text in (("message", message), ("note", note)):
        src = by_source.get(key)
        if text and src and src["label"] != NO_INFO:
            try:
                toks = model.explain(text, src["label"])
            except Exception:
                toks = []
            if toks:
                out[key] = toks
    return out


def _top(p: dict[str, float]) -> tuple[str, float]:
    y = max(p, key=p.get)
    return y, p[y]


def classify_local(
    message: str | None,
    note: str | None,
    model,
    explain: bool = True,
    message_id: str | None = None,
    note_id: str | None = None,
) -> dict:
    """Локальная модель: каждая запись классифицируется отдельно, затем результаты сводятся.

    explain=True считает SHAP (медленнее); explain=False — быстрый режим для онлайна,
    основание вывода тогда берётся по наивному Байесу.
    """
    src = {}
    texts = {}
    if message:
        src["message"] = _top(model.predict_proba(message))
        texts["message"] = message
    if note:
        src["note"] = _top(model.predict_proba(note))
        texts["note"] = note
    evidence = _evidence(model, texts, {"message": message_id, "note": note_id}, src, shap=explain)
    cites = ". ".join(_cite(e) for e in evidence)
    cites = f"{cites}. " if cites else ""

    informative = {k: v for k, v in src.items() if v[0] != NO_INFO and v[1] >= 0.45}
    conflict = False
    if not informative:
        category, conf = "иное", 0.3
        expl = f"{cites}Ни одна запись не называет причину — нужна проверка мастером."
        needs = True
    elif len(informative) == 1:
        k, (category, conf) = next(iter(informative.items()))
        other = "заметка мастера" if k == "message" else "сообщение станка"
        expl = f"{cites}Причину называет только одна запись; {other} её не уточняет."
        needs = conf < 0.7
    else:
        (cm, pm), (cn, pn) = informative["message"], informative["note"]
        if cm == cn:
            category, conf = cm, min(0.99, 1 - (1 - pm) * (1 - pn))
            expl = f"{cites}Обе записи указывают на одну причину."
            needs = False
        else:
            conflict, needs = True, True
            # заметка мастера описывает фактическое событие — ей приоритет, но с флагом
            category, conf = cn, round(min(pm, pn) * 0.5, 2)
            expl = (
                f"{cites}Записи противоречат друг другу. "
                f"Предварительно взята версия мастера — подтвердите или уточните причину."
            )
    by_source = {k: {"label": v[0], "p": round(v[1], 2)} for k, v in src.items()}
    return {
        "category": category,
        "confidence": round(conf, 2),
        "explanation": expl,
        "conflict": conflict,
        "needs_review": needs,
        "by_source": by_source,
        "evidence": evidence,
        "explain_tokens": explain_tokens(model, message, note, by_source) if explain else {},
        "engine": getattr(model, "engine", "local"),
    }


def _local_question(local: dict) -> str:
    if local["conflict"]:
        return "Что фактически произошло: неисправность оборудования или причина, указанная в журнале?"
    if local["needs_review"]:
        return "Уточните, чем была вызвана остановка — в записях причина не названа."
    return ""


def classify(
    message: str | None,
    note: str | None,
    model,
    explain: bool = True,
    message_id: str | None = None,
    note_id: str | None = None,
) -> dict:
    """Причина остановки по локальной модели (CatBoost + Байес) и уточняющий вопрос мастеру."""
    local = classify_local(message, note, model, explain=explain, message_id=message_id, note_id=note_id)
    local["question"] = _local_question(local)
    return local


# ---------------------------------------------------------------- обучение на решениях мастера
def retrain(train_path: Path, decisions: list[dict]):
    """Переобучает локальную модель: базовая выборка + заметки, по которым мастер принял решение.

    Заметка мастера описывает фактическое событие, поэтому она добавляется с категорией мастера.
    Сообщение станка добавляется, только если мастер согласился с его версией (иначе это симптом,
    а не причина, и оно испортило бы модель).
    """
    global _MODEL
    texts, labels = _train_rows(train_path)
    for d in decisions:
        if d.get("note"):
            texts.append(d["note"])
            labels.append(d["category"])
        if d.get("message") and d.get("message_label") == d["category"]:
            texts.append(d["message"])
            labels.append(d["category"])
    _MODEL = _build(texts, labels)
    return _MODEL
