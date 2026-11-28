"""Проверка SQLAlchemy-хранилища и JWT-авторизации (роли master и viewer)."""
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.environ.setdefault("DB_PATH", str(Path(tempfile.mkdtemp()) / "test_auth.db"))

from fastapi.testclient import TestClient  # noqa: E402

from backend.main import app  # noqa: E402

client = TestClient(app)


def test_jwt_roles_master_and_viewer(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", "test-secret-key-for-unit-tests-32b")
    monkeypatch.setenv("DEMO_MASTER_USER", "master_test")
    monkeypatch.setenv("DEMO_MASTER_PASS", "pass_m")
    monkeypatch.setenv("DEMO_VIEWER_USER", "viewer_test")
    monkeypatch.setenv("DEMO_VIEWER_PASS", "pass_v")

    bad = client.post("/api/auth/login", json={"username": "master_test", "password": "wrong"})
    assert bad.status_code == 401

    m_tok = client.post("/api/auth/login", json={"username": "master_test", "password": "pass_m"}).json()["access_token"]
    v_tok = client.post("/api/auth/login", json={"username": "viewer_test", "password": "pass_v"}).json()["access_token"]

    me_v = client.get("/api/auth/me", headers={"Authorization": f"Bearer {v_tok}"}).json()
    assert me_v["authenticated"] and me_v["user"]["role"] == "viewer"

    shift = client.get("/api/shifts/TPA-01/S01").json()
    stop_id = shift["stops"][0]["record_id"]

    # Руководитель (viewer) не может менять решения
    forbidden = client.post(
        f"/api/shifts/TPA-01/S01/stops/{stop_id}/decision",
        json={"category": "поломка"},
        headers={"Authorization": f"Bearer {v_tok}"},
    )
    assert forbidden.status_code == 403

    # Мастер (master) может сохранять и удалять решения
    ok = client.post(
        f"/api/shifts/TPA-01/S01/stops/{stop_id}/decision",
        json={"category": "поломка", "master": "Иван"},
        headers={"Authorization": f"Bearer {m_tok}"},
    )
    assert ok.status_code == 200
    undo = client.delete(
        f"/api/shifts/TPA-01/S01/stops/{stop_id}/decision",
        headers={"Authorization": f"Bearer {m_tok}"},
    )
    assert undo.status_code == 200
