"""Единый доступ к облачной языковой модели.

Провайдер выбирается по ключу в .env:
    ANTHROPIC_API_KEY → Claude   (модель: LLM_MODEL, по умолчанию claude-sonnet-5-5)
    OPENAI_API_KEY    → OpenAI   (модель: OPENAI_MODEL, по умолчанию gpt-4.1-mini)
Если ключа нет или запрос упал — функции возвращают None, и система работает на локальной модели.
"""

from __future__ import annotations

import json
import os


def provider() -> str | None:
    if os.getenv("ANTHROPIC_API_KEY"):
        return "anthropic"
    if os.getenv("OPENAI_API_KEY"):
        return "openai"
    return None


def model_name() -> str | None:
    p = provider()
    if p == "anthropic":
        return os.getenv("LLM_MODEL", "claude-sonnet-5-5")
    if p == "openai":
        return os.getenv("OPENAI_MODEL", "gpt-4.1-mini")
    return None


def enabled() -> bool:
    return provider() is not None


def chat(system: str, user: str, max_tokens: int = 600) -> str | None:
    p = provider()
    try:
        if p == "anthropic":
            import anthropic

            client = anthropic.Anthropic(timeout=30)
            r = client.messages.create(
                model=model_name(),
                max_tokens=max_tokens,
                system=system,
                messages=[{"role": "user", "content": user}],
            )
            return "".join(b.text for b in r.content if getattr(b, "type", "") == "text")
        if p == "openai":
            from openai import OpenAI

            client = OpenAI(timeout=30)
            r = client.chat.completions.create(
                model=model_name(),
                max_tokens=max_tokens,
                messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
            )
            return r.choices[0].message.content
    except Exception as e:  # сеть, ключ, лимиты — тихий откат
        print(f"[llm] {p} error, fallback:", e)
    return None


def chat_json(system: str, user: str, max_tokens: int = 600) -> dict | None:
    text = chat(system, user, max_tokens)
    if not text:
        return None
    try:
        return json.loads(text[text.find("{") : text.rfind("}") + 1])
    except Exception:
        print("[llm] bad JSON:", text[:200])
        return None
