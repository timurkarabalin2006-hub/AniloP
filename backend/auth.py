"""JWT-авторизация с двумя ролями: master (мастер, может править) и viewer (руководитель, только просмотр).

Учётные записи читаются из переменных окружения, без захардкоженных паролей в коде.
"""
from __future__ import annotations

import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import Depends, HTTPException, Request
from pydantic import BaseModel

_RUNTIME_SECRET = secrets.token_urlsafe(32)
ALGORITHM = "HS256"
TOKEN_TTL_HOURS = 24


def _secret() -> str:
    return os.getenv("JWT_SECRET") or _RUNTIME_SECRET


def auth_required() -> bool:
    return os.getenv("AUTH_REQUIRED", "false").lower() in ("1", "true", "yes")


def _users() -> dict[str, dict]:
    users: dict[str, dict] = {}
    m_user = os.getenv("DEMO_MASTER_USER", "").strip()
    m_pass = os.getenv("DEMO_MASTER_PASS", "")
    if m_user and m_pass:
        users[m_user] = {"username": m_user, "password": m_pass, "role": "master", "title": "Мастер смены"}
    v_user = os.getenv("DEMO_VIEWER_USER", "").strip()
    v_pass = os.getenv("DEMO_VIEWER_PASS", "")
    if v_user and v_pass:
        users[v_user] = {"username": v_user, "password": v_pass, "role": "viewer", "title": "Руководитель"}
    return users


class LoginRequest(BaseModel):
    username: str
    password: str


class AuthUser(BaseModel):
    username: str
    role: str
    title: str


def authenticate(username: str, password: str) -> AuthUser | None:
    u = _users().get(username.strip())
    if not u or not hmac.compare_digest(u["password"], password):
        return None
    return AuthUser(username=u["username"], role=u["role"], title=u["title"])


def create_token(user: AuthUser) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user.username,
        "role": user.role,
        "title": user.title,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=TOKEN_TTL_HOURS)).timestamp()),
    }
    return jwt.encode(payload, _secret(), algorithm=ALGORITHM)


def decode_token(token: str) -> AuthUser:
    try:
        data = jwt.decode(token, _secret(), algorithms=[ALGORITHM])
        return AuthUser(username=str(data["sub"]), role=str(data["role"]), title=str(data.get("title", "")))
    except jwt.PyJWTError as exc:
        raise HTTPException(401, "Недействительный или истёкший токен") from exc


def get_optional_user(request: Request) -> AuthUser | None:
    header = request.headers.get("Authorization", "")
    if not header:
        return None
    if not header.lower().startswith("bearer "):
        raise HTTPException(401, "Ожидается Bearer-токен")
    return decode_token(header.split(" ", 1)[1].strip())


def require_master(user: AuthUser | None = Depends(get_optional_user)) -> AuthUser | None:
    if user is None:
        if auth_required():
            raise HTTPException(401, "Требуется авторизация")
        return None
    if user.role != "master":
        raise HTTPException(403, "Действие доступно только мастеру")
    return user
