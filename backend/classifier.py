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


def _exact(text: str | None, quote: object) -> str | None:
    """Фрагмент текста, совпадающий с цитатой без учёта регистра, — в написании исходной записи."""
    if not text or not isinstance(quote, str) or not quote.strip():
        return None
    q = quote.strip().strip("«»\"'.,")
    i = _norm(text).find(_norm(q))
    return text[i : i + len(q)] if i >= 0 and q else None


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
        needs = conf < 0.6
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
 "explanation": "1-2 предложения для мастера: почему эта причина; сошлись на номера обеих записей \
в квадратных скобках и на их слова",
 "quotes": {"message": ["точная цитата из сообщения станка"], "note": ["точная цитата из заметки мастера"]},
 "question": "один уточняющий вопрос мастеру или пустая строка"}
В quotes — 1-2 коротких фрагмента (1-3 слова), скопированных из записи буква в букву: \
они подсвечиваются в тексте. Если записи нет — пустой список."""


def _examples_block(examples: list[dict] | None) -> str:
    if not examples:
        return ""
    lines = [
        f"- станок: «{e.get('message') or '—'}»; мастер: «{e.get('note') or '—'}» → {e['category']}"
        for e in examples[-12:]
    ]
    return "\nПримеры прошлых решений мастеров этого цеха:\n" + "\n".join(lines) + "\n"


def classify_llm(
    message: str | None,
    note: str | None,
    local: dict,
    context: dict | None = None,
    examples: list[dict] | None = None,
) -> dict | None:
    from . import llm

    if not llm.enabled():
        return None
    ctx = context or {}
    ctx_lines = []
    if ctx.get("start"):
        ctx_lines.append(
            f"Интервал остановки: {ctx['start'][11:16]}–{ctx['end'][11:16]}, {ctx.get('minutes')} мин"
        )
    if ctx.get("product"):
        ctx_lines.append(f"Изделие: {ctx['product']}, станок {ctx.get('machine_id', '')}")
    if ctx.get("before"):
        ctx_lines.append(f"Перед остановкой: {ctx['before']}; после: {ctx.get('after', '—')}")
    ids = local.get("ids", {})
    mid = f" [{ids['message']}]" if ids.get("message") else ""
    nid = f" [{ids['note']}]" if ids.get("note") else ""
    user = (
        f"Сообщение станка{mid}: {message or '— нет —'}\n"
        f"Заметка мастера{nid}: {note or '— нет —'}\n"
        + ("\n".join(ctx_lines) + "\n" if ctx_lines else "")
        + f"Подсказка простой локальной модели (может ошибаться): "
        f"{json.dumps(local['by_source'], ensure_ascii=False)}\n" + _examples_block(examples)
    )
    data = llm.chat_json(_SYSTEM, user, max_tokens=400)
    if not data or data.get("category") not in CATEGORIES:
        return None
    try:
        conf = max(0.0, min(1.0, float(data.get("confidence", 0.7))))
    except (TypeError, ValueError):
        conf = 0.7
    texts = {"message": message, "note": note}
    quotes = data.get("quotes") if isinstance(data.get("quotes"), dict) else {}
    evidence = []
    for ev in local.get("evidence", []):
        # цитаты модели принимаем, только если они дословно есть в записи; иначе — слова локальной модели
        valid = [q for q in (_exact(texts[ev["source"]], x) for x in quotes.get(ev["source"]) or []) if q]
        # метку по записи не показываем: это вывод локальной модели, он может расходиться с LLM
        evidence.append({**ev, "label": None, "quotes": valid[:2] or ev["quotes"]})
    expl = str(data.get("explanation", "")).strip()
    missing = [e for e in evidence if e.get("record_id") and e["record_id"] not in expl]
    if missing:  # объяснение обязано ссылаться на обе записи
        refs = "; ".join(f"{e['record_id']} " + ", ".join(f"«{q}»" for q in e["quotes"]) for e in missing)
        expl = f"{expl} Основание: {refs}.".strip()
    return {
        "category": data["category"],
        "confidence": round(conf, 2),
        "explanation": expl,
        "question": str(data.get("question", "") or "").strip(),
        "conflict": bool(data.get("conflict", False)),
        "needs_review": bool(data.get("needs_review", False)),
        "by_source": local["by_source"],
        "evidence": evidence,
        "engine": f"{llm.provider()}:{llm.model_name()}",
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
    use_llm: bool = True,
    context: dict | None = None,
    examples: list[dict] | None = None,
    explain: bool = True,
    message_id: str | None = None,
    note_id: str | None = None,
) -> dict:
    """Причина остановки: LLM (если есть ключ) поверх локальной модели; при сбое LLM — локальная."""
    local = classify_local(message, note, model, explain=explain, message_id=message_id, note_id=note_id)
    local["question"] = _local_question(local)
    if use_llm:
        res = classify_llm(
            message, note, {**local, "ids": {"message": message_id, "note": note_id}}, context, examples
        )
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
            texts.append(d["note"])
            labels.append(d["category"])
        if d.get("message") and d.get("message_label") == d["category"]:
            texts.append(d["message"])
            labels.append(d["category"])
    _MODEL = _build(texts, labels)
    return _MODEL
