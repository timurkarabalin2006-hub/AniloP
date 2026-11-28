"""Определение вероятной причины остановки по сообщению станка и заметке мастера.

Два уровня:
1. Обученная локальная модель (всегда доступна, без интернета): ансамбль CatBoost (мешок слов)
   и мультиномиального наивного Байеса (слова и символьные n-граммы), обучается при старте
   на data/train_reasons.csv. Вклад слов в решение объясняется через SHAP (см. ml_catboost.py).
   Каждую запись (сообщение, заметку) классифицирует отдельно, затем сводит результаты.
   Если CatBoost не установлен, работает один наивный Байес.
2. Большая языковая модель (Claude или OpenAI — по ключу в .env): получает обе записи, контекст
   остановки, подсказку локальной модели и примеры решений мастеров; возвращает категорию,
   уверенность, объяснение и уточняющий вопрос в JSON.
   При ошибке сети или ключа — откат на локальную модель, демо не падает.

Если сообщение и заметка указывают на разные причины, решение помечается как противоречие
и мастеру предлагается уточнить причину.
"""
from __future__ import annotations

import csv
import json
import math
import os
import re
from collections import Counter, defaultdict
from pathlib import Path

CATEGORIES = ["поломка", "переналадка", "ожидание сырья", "иное"]
NO_INFO = "нет_информации"


def _tokens(text: str) -> list[str]:
    t = text.lower().replace("ё", "е")
    words = re.findall(r"[а-яa-z0-9]+", t)
    feats = [f"w:{w}" for w in words]
    feats += [f"s:{w[:5]}" for w in words if len(w) > 5]  # грубый стемминг
    for w in words:
        p = f" {w} "
        feats += [f"c:{p[i:i+4]}" for i in range(len(p) - 3)]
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


NaiveBayes.engine = "local-naive-bayes"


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


def classify_local(message: str | None, note: str | None, model, explain: bool = True) -> dict:
    src = {}
    if message:
        src["message"] = _top(model.predict_proba(message))
    if note:
        src["note"] = _top(model.predict_proba(note))

    informative = {k: v for k, v in src.items() if v[0] != NO_INFO and v[1] >= 0.45}
    conflict = False
    if not informative:
        category, conf = "иное", 0.3
        expl = "Ни сообщение станка, ни заметка мастера не называют причину — нужна проверка мастером."
        needs = True
    elif len(informative) == 1:
        k, (category, conf) = next(iter(informative.items()))
        who = "сообщению станка" if k == "message" else "заметке мастера"
        other = "заметка мастера" if k == "message" else "сообщение станка"
        expl = f"Причина определена по {who}; {other} причину не уточняет."
        needs = conf < 0.6
    else:
        (cm, pm), (cn, pn) = informative["message"], informative["note"]
        if cm == cn:
            category, conf = cm, min(0.99, 1 - (1 - pm) * (1 - pn))
            expl = "Сообщение станка и заметка мастера указывают на одну причину."
            needs = False
        else:
            conflict, needs = True, True
            # заметка мастера описывает фактическое событие — ей приоритет, но с флагом
            category, conf = cn, round(min(pm, pn) * 0.5, 2)
            expl = (f"Противоречие: станок сообщает «{cm}», мастер пишет «{cn}». "
                    f"Предварительно взята версия мастера — подтвердите или уточните причину.")
    by_source = {k: {"label": v[0], "p": round(v[1], 2)} for k, v in src.items()}
    return {
        "category": category, "confidence": round(conf, 2), "explanation": expl,
        "conflict": conflict, "needs_review": needs,
        "by_source": by_source,
        "explain_tokens": explain_tokens(model, message, note, by_source) if explain else {},
        "engine": getattr(model, "engine", "local"),
    }


_SYSTEM = """Ты — опытный технолог литья пластмасс и помогаешь мастеру смены разобрать остановку \
термопластавтомата (ТПА). Определи вероятную причину остановки.

Категории (строго одна): поломка, переналадка, ожидание сырья, иное.
- поломка: отказ или неисправность оборудования, пресс-формы, гидравлики, нагрева, электрики, ремонт;
- переналадка: смена пресс-формы, изделия, цвета, материала, настройка режима, пробные отливки;
- ожидание сырья: нет гранулы или красителя, пустой бункер, не подвезли материал, сушка материала;
- иное: всё остальное (перерыв не по графику, проверка ОТК, пересчёт тары, уборка, нет оператора).

Как рассуждать:
1. Сообщение станка — это симптом, который увидел контроллер. Оно бывает вторичным: защита или
   «цикл прерван» срабатывают и при штатной остановке. Заметка мастера описывает фактическое событие.
2. Если записи согласуются — уверенность высокая.
3. Если записи указывают на разные причины — conflict=true, needs_review=true. Выбери более
   вероятную причину с учётом длительности и контекста и сформулируй мастеру один конкретный вопрос.
4. Если ни одна запись не называет причину — category по контексту или «иное», needs_review=true
   и вопрос, что уточнить.
5. Учитывай примеры решений мастеров этого цеха — это правила конкретного производства.

Ответ — только JSON без текста вокруг:
{"category": "...", "confidence": 0.0-1.0, "conflict": true/false, "needs_review": true/false,
 "explanation": "1-2 предложения для мастера: почему эта причина, на какие слова опираешься",
 "question": "один уточняющий вопрос мастеру или пустая строка"}"""


def _examples_block(examples: list[dict] | None) -> str:
    if not examples:
        return ""
    lines = [f"- станок: «{e.get('message') or '—'}»; мастер: «{e.get('note') or '—'}» → {e['category']}"
             for e in examples[-12:]]
    return "\nПримеры прошлых решений мастеров этого цеха:\n" + "\n".join(lines) + "\n"


def classify_llm(message: str | None, note: str | None, local: dict,
                 context: dict | None = None, examples: list[dict] | None = None) -> dict | None:
    from . import llm
    if not llm.enabled():
        return None
    ctx = context or {}
    ctx_lines = []
    if ctx.get("start"):
        ctx_lines.append(f"Интервал остановки: {ctx['start'][11:16]}–{ctx['end'][11:16]}, {ctx.get('minutes')} мин")
    if ctx.get("product"):
        ctx_lines.append(f"Изделие: {ctx['product']}, станок {ctx.get('machine_id', '')}")
    if ctx.get("before"):
        ctx_lines.append(f"Перед остановкой: {ctx['before']}; после: {ctx.get('after', '—')}")
    user = (f"Сообщение станка: {message or '— нет —'}\n"
            f"Заметка мастера: {note or '— нет —'}\n"
            + ("\n".join(ctx_lines) + "\n" if ctx_lines else "")
            + f"Подсказка простой локальной модели (может ошибаться): "
              f"{json.dumps(local['by_source'], ensure_ascii=False)}\n"
            + _examples_block(examples))
    data = llm.chat_json(_SYSTEM, user, max_tokens=400)
    if not data or data.get("category") not in CATEGORIES:
        return None
    try:
        conf = max(0.0, min(1.0, float(data.get("confidence", 0.7))))
    except (TypeError, ValueError):
        conf = 0.7
    return {
        "category": data["category"],
        "confidence": round(conf, 2),
        "explanation": str(data.get("explanation", "")).strip(),
        "question": str(data.get("question", "") or "").strip(),
        "conflict": bool(data.get("conflict", False)),
        "needs_review": bool(data.get("needs_review", False)),
        "by_source": local["by_source"],
        "engine": f"{llm.provider()}:{llm.model_name()}",
    }


def _local_question(local: dict) -> str:
    if local["conflict"]:
        return "Что фактически произошло: неисправность оборудования или причина, указанная в журнале?"
    if local["needs_review"]:
        return "Уточните, чем была вызвана остановка — в записях причина не названа."
    return ""


def classify(message: str | None, note: str | None, model, use_llm: bool = True,
             context: dict | None = None, examples: list[dict] | None = None,
             explain: bool = True) -> dict:
    local = classify_local(message, note, model, explain=explain)
    local["question"] = _local_question(local)
    if use_llm:
        res = classify_llm(message, note, local, context, examples)
        if res:
            # противоречие, найденное любой из моделей, показываем мастеру
            if local["conflict"] and not res["conflict"]:
                res["conflict"] = True
                res["question"] = res["question"] or local["question"]
            res["needs_review"] = res["needs_review"] or res["conflict"]
            res["local"] = {"category": local["category"], "confidence": local["confidence"]}
            res["explain_tokens"] = local["explain_tokens"]
            return res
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
            texts.append(d["note"]); labels.append(d["category"])
        if d.get("message") and d.get("message_label") == d["category"]:
            texts.append(d["message"]); labels.append(d["category"])
    _MODEL = _build(texts, labels)
    return _MODEL
