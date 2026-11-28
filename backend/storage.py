"""SQLAlchemy-хранилище (PostgreSQL / SQLite): решения мастера, кэш модели, события эмулятора.

Исходные CSV не меняются — решения мастера хранятся отдельно и накладываются поверх.
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import Integer, PrimaryKeyConstraint, String, Text, create_engine, delete, select
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker


class Base(DeclarativeBase):
    pass


class DecisionRow(Base):
    __tablename__ = "decisions"

    shift_key: Mapped[str] = mapped_column(String(128), primary_key=True)
    stop_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    category: Mapped[str] = mapped_column(String(64), nullable=False)
    model_category: Mapped[str | None] = mapped_column(String(64), nullable=True)
    master: Mapped[str | None] = mapped_column(String(128), nullable=True)
    comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    decided_at: Mapped[str] = mapped_column(String(64), nullable=False)

    def to_dict(self) -> dict:
        return {
            "shift_key": self.shift_key,
            "stop_id": self.stop_id,
            "category": self.category,
            "model_category": self.model_category,
            "master": self.master,
            "comment": self.comment,
            "decided_at": self.decided_at,
        }


class DecisionLogRow(Base):
    __tablename__ = "decision_log"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    shift_key: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    stop_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    category: Mapped[str] = mapped_column(String(64), nullable=False)
    model_category: Mapped[str | None] = mapped_column(String(64), nullable=True)
    master: Mapped[str | None] = mapped_column(String(128), nullable=True)
    comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    decided_at: Mapped[str] = mapped_column(String(64), nullable=False)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "shift_key": self.shift_key,
            "stop_id": self.stop_id,
            "category": self.category,
            "model_category": self.model_category,
            "master": self.master,
            "comment": self.comment,
            "decided_at": self.decided_at,
        }


class PredictionRow(Base):
    __tablename__ = "predictions"
    __table_args__ = (PrimaryKeyConstraint("shift_key", "stop_id", "engine"),)

    shift_key: Mapped[str] = mapped_column(String(128), nullable=False)
    stop_id: Mapped[str] = mapped_column(String(256), nullable=False)
    engine: Mapped[str] = mapped_column(String(128), nullable=False)
    payload: Mapped[str] = mapped_column(Text, nullable=False)


class LiveEventRow(Base):
    __tablename__ = "live_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    machine_id: Mapped[str] = mapped_column(String(64), nullable=False)
    shift_id: Mapped[str] = mapped_column(String(64), nullable=False)
    type: Mapped[str] = mapped_column(String(64), nullable=False)
    time: Mapped[str] = mapped_column(String(64), nullable=False)
    payload: Mapped[str] = mapped_column(Text, nullable=False)
    received_at: Mapped[str] = mapped_column(String(64), nullable=False)


def _resolve_url(path: Path | str | None = None, database_url: str | None = None) -> str:
    url = (database_url or os.getenv("DATABASE_URL") or "").strip()
    if url:
        return url
    db_path = Path(path) if path is not None else Path(os.getenv("DB_PATH", "data/anilop.db"))
    db_path.parent.mkdir(parents=True, exist_ok=True)
    return f"sqlite:///{db_path.resolve().as_posix()}"


class Storage:
    def __init__(self, path: Path | str | None = None, database_url: str | None = None):
        self.url = _resolve_url(path=path, database_url=database_url)
        kwargs: dict = {"future": True}
        if self.url.startswith("sqlite"):
            kwargs["connect_args"] = {"check_same_thread": False}
        else:
            kwargs["pool_pre_ping"] = True
        self.engine = create_engine(self.url, **kwargs)
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine, expire_on_commit=False)

    @staticmethod
    def _now() -> str:
        return datetime.now(timezone.utc).isoformat(timespec="seconds")

    # --- решения мастера ---
    def save_decision(
        self,
        shift_key: str,
        stop_id: str,
        category: str,
        model_category: str | None,
        master: str | None,
        comment: str | None,
    ) -> dict:
        now = self._now()
        with self.Session() as s:
            existing = s.get(DecisionRow, (shift_key, stop_id))
            if existing:
                existing.category = category
                existing.model_category = model_category
                existing.master = master
                existing.comment = comment
                existing.decided_at = now
                row_obj = existing
            else:
                row_obj = DecisionRow(
                    shift_key=shift_key,
                    stop_id=stop_id,
                    category=category,
                    model_category=model_category,
                    master=master,
                    comment=comment,
                    decided_at=now,
                )
                s.add(row_obj)
            s.add(
                DecisionLogRow(
                    shift_key=shift_key,
                    stop_id=stop_id,
                    category=category,
                    model_category=model_category,
                    master=master,
                    comment=comment,
                    decided_at=now,
                )
            )
            s.commit()
            return row_obj.to_dict()

    def delete_decision(self, shift_key: str, stop_id: str) -> None:
        with self.Session() as s:
            s.execute(
                delete(DecisionRow).where(
                    DecisionRow.shift_key == shift_key,
                    DecisionRow.stop_id == stop_id,
                )
            )
            s.commit()

    def get_decisions(self, shift_key: str) -> dict[str, dict]:
        with self.Session() as s:
            rows = s.scalars(select(DecisionRow).where(DecisionRow.shift_key == shift_key)).all()
            return {r.stop_id: r.to_dict() for r in rows}

    def all_decisions(self) -> list[dict]:
        with self.Session() as s:
            rows = s.scalars(select(DecisionRow).order_by(DecisionRow.decided_at)).all()
            return [r.to_dict() for r in rows]

    def decision_history(self, shift_key: str, stop_id: str) -> list[dict]:
        with self.Session() as s:
            rows = s.scalars(
                select(DecisionLogRow)
                .where(DecisionLogRow.shift_key == shift_key, DecisionLogRow.stop_id == stop_id)
                .order_by(DecisionLogRow.id.desc())
            ).all()
            return [r.to_dict() for r in rows]

    # --- кэш выводов модели (чтобы не вызывать LLM повторно) ---
    def get_prediction(self, shift_key: str, stop_id: str, engine: str) -> dict | None:
        with self.Session() as s:
            row = s.get(PredictionRow, (shift_key, stop_id, engine))
            return json.loads(row.payload) if row else None

    def put_prediction(self, shift_key: str, stop_id: str, engine: str, payload: dict) -> None:
        serialized = json.dumps(payload, ensure_ascii=False)
        with self.Session() as s:
            existing = s.get(PredictionRow, (shift_key, stop_id, engine))
            if existing:
                existing.payload = serialized
            else:
                s.add(PredictionRow(shift_key=shift_key, stop_id=stop_id, engine=engine, payload=serialized))
            s.commit()

    def clear_predictions(self, engine: str | None = None) -> None:
        with self.Session() as s:
            stmt = delete(PredictionRow)
            if engine:
                stmt = stmt.where(PredictionRow.engine == engine)
            s.execute(stmt)
            s.commit()

    # --- события эмулятора ---
    def add_event(self, run_id: str, ev: dict) -> int:
        with self.Session() as s:
            row = LiveEventRow(
                run_id=run_id,
                machine_id=ev["machine_id"],
                shift_id=ev["shift_id"],
                type=ev["type"],
                time=ev["time"],
                payload=json.dumps(ev, ensure_ascii=False),
                received_at=self._now(),
            )
            s.add(row)
            s.commit()
            return row.id

    def events(self, run_id: str, after_id: int = 0) -> list[dict]:
        with self.Session() as s:
            rows = s.scalars(
                select(LiveEventRow)
                .where(LiveEventRow.run_id == run_id, LiveEventRow.id > after_id)
                .order_by(LiveEventRow.id)
            ).all()
            return [{"id": r.id, "received_at": r.received_at, **json.loads(r.payload)} for r in rows]
