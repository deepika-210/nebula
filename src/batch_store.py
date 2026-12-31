"""SQLite-backed batch job store with a dedicated single writer thread.

Tracks ``batch_status`` (``QUEUED`` | ``DONE`` | ``FAILED``) separately from
``route`` (``AUTO_ACCEPT`` | ``NEEDS_HUMAN_REVIEW`` | ``DUPLICATE_SKIPPED`` | ``FAILED``).
"""

from __future__ import annotations

import json
import queue
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

BATCH_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS batch_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_id TEXT NOT NULL,
    file_path TEXT NOT NULL,
    filename TEXT NOT NULL,
    content_hash TEXT,
    batch_status TEXT NOT NULL CHECK(batch_status IN ('QUEUED', 'DONE', 'FAILED')),
    route TEXT,
    is_duplicate INTEGER NOT NULL DEFAULT 0,
    confidence REAL,
    validation_status TEXT,
    template_name TEXT,
    template_ambiguous INTEGER NOT NULL DEFAULT 0,
    error_reason TEXT,
    result_json TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    processed_at TEXT,
    UNIQUE(batch_id, file_path)
);
CREATE INDEX IF NOT EXISTS idx_batch_jobs_status ON batch_jobs(batch_id, batch_status);
CREATE INDEX IF NOT EXISTS idx_batch_jobs_hash ON batch_jobs(batch_id, content_hash);
"""


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def init_db(db_path: str | Path) -> sqlite3.Connection:
    """Open and initialize the SQLite batch database in WAL mode."""
    path = Path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.executescript(BATCH_SCHEMA_SQL)
    conn.commit()
    return conn


def register_files(
    conn: sqlite3.Connection,
    batch_id: str,
    file_paths: list[Path],
) -> int:
    """Idempotently enqueue discovered files with ``batch_status='QUEUED'``."""
    now = _utc_now()
    rows = [
        (batch_id, str(p.resolve()), p.name, "QUEUED", now, now)
        for p in file_paths
    ]
    before = conn.total_changes
    conn.executemany(
        """
        INSERT OR IGNORE INTO batch_jobs
            (batch_id, file_path, filename, batch_status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        rows,
    )
    conn.commit()
    return conn.total_changes - before


def get_pending_jobs(
    conn: sqlite3.Connection,
    batch_id: str,
    *,
    retry_failed: bool = False,
) -> list[dict[str, Any]]:
    """Return jobs that should be processed on this run."""
    statuses = ("QUEUED", "FAILED") if retry_failed else ("QUEUED",)
    placeholders = ",".join("?" for _ in statuses)
    rows = conn.execute(
        f"""
        SELECT id, batch_id, file_path, filename, batch_status, attempts
        FROM batch_jobs
        WHERE batch_id = ? AND batch_status IN ({placeholders})
        ORDER BY id ASC
        """,
        (batch_id, *statuses),
    ).fetchall()
    return [dict(r) for r in rows]


def get_completed_hashes(conn: sqlite3.Connection, batch_id: str) -> set[str]:
    """Return SHA-256 hashes of all non-duplicate DONE jobs in this batch."""
    rows = conn.execute(
        """
        SELECT content_hash
        FROM batch_jobs
        WHERE batch_id = ?
          AND batch_status = 'DONE'
          AND is_duplicate = 0
          AND content_hash IS NOT NULL
        """,
        (batch_id,),
    ).fetchall()
    return {str(r["content_hash"]) for r in rows}


def get_status_counts(conn: sqlite3.Connection, batch_id: str) -> dict[str, int]:
    """Return counts grouped by ``batch_status`` and ``route``."""
    status_rows = conn.execute(
        """
        SELECT batch_status, COUNT(*) AS cnt
        FROM batch_jobs
        WHERE batch_id = ?
        GROUP BY batch_status
        """,
        (batch_id,),
    ).fetchall()
    route_rows = conn.execute(
        """
        SELECT route, COUNT(*) AS cnt
        FROM batch_jobs
        WHERE batch_id = ? AND route IS NOT NULL
        GROUP BY route
        """,
        (batch_id,),
    ).fetchall()

    counts = {
        "QUEUED": 0,
        "DONE": 0,
        "FAILED": 0,
        "AUTO_ACCEPT": 0,
        "NEEDS_HUMAN_REVIEW": 0,
        "DUPLICATE_SKIPPED": 0,
        "ROUTE_FAILED": 0,
    }
    for row in status_rows:
        counts[str(row["batch_status"])] = int(row["cnt"])
    for row in route_rows:
        key = str(row["route"])
        if key == "FAILED":
            counts["ROUTE_FAILED"] = int(row["cnt"])
        else:
            counts[key] = int(row["cnt"])
    return counts


def apply_job_result(conn: sqlite3.Connection, batch_id: str, file_path: str, result: dict[str, Any]) -> None:
    """Persist a single ``process_record()`` outcome inside the SQLite database."""
    now = _utc_now()
    template_info = result.get("template") or {}
    validation = result.get("validation") or {}
    conn.execute(
        """
        UPDATE batch_jobs
        SET content_hash = ?,
            batch_status = ?,
            route = ?,
            is_duplicate = ?,
            confidence = ?,
            validation_status = ?,
            template_name = ?,
            template_ambiguous = ?,
            error_reason = ?,
            result_json = ?,
            attempts = attempts + 1,
            updated_at = ?,
            processed_at = ?
        WHERE batch_id = ? AND file_path = ?
        """,
        (
            result.get("content_hash"),
            result.get("batch_status", "FAILED"),
            result.get("route", "FAILED"),
            1 if result.get("is_duplicate") else 0,
            result.get("confidence"),
            validation.get("status"),
            template_info.get("template_name") if template_info else None,
            1 if template_info.get("ambiguous") else 0,
            result.get("error_reason"),
            json.dumps(result, ensure_ascii=False, default=str),
            now,
            result.get("processed_at") or now,
            batch_id,
            str(Path(file_path).resolve()),
        ),
    )


def get_failed_jobs(conn: sqlite3.Connection, batch_id: str, limit: int = 50) -> list[dict[str, Any]]:
    """Return failed jobs with their saved error reasons."""
    rows = conn.execute(
        """
        SELECT filename, file_path, error_reason, attempts, updated_at
        FROM batch_jobs
        WHERE batch_id = ? AND batch_status = 'FAILED'
        ORDER BY id ASC
        LIMIT ?
        """,
        (batch_id, limit),
    ).fetchall()
    return [dict(r) for r in rows]


class SingleSQLiteWriter:
    """Dedicated background thread that serializes all SQLite writes via a queue.

    Concurrent worker threads submit results through ``enqueue()`` so only one
    SQLite connection ever writes to the database file.
    """

    def __init__(self, db_path: str | Path, commit_every: int = 25) -> None:
        self.db_path = Path(db_path)
        self.commit_every = max(1, commit_every)
        self._queue: queue.Queue[tuple[str, str, dict[str, Any]] | None] = queue.Queue()
        self._error: BaseException | None = None
        self._written = 0
        self._thread = threading.Thread(target=self._run, name="sqlite-single-writer", daemon=True)

    @property
    def written_count(self) -> int:
        return self._written

    def start(self) -> "SingleSQLiteWriter":
        self._thread.start()
        return self

    def enqueue(self, batch_id: str, file_path: str, result: dict[str, Any]) -> None:
        if self._error is not None:
            raise RuntimeError(f"SQLite writer failed: {self._error}") from self._error
        self._queue.put((batch_id, file_path, result))

    def close(self) -> None:
        self._queue.put(None)
        self._thread.join()
        if self._error is not None:
            raise RuntimeError(f"SQLite writer failed: {self._error}") from self._error

    def __enter__(self) -> "SingleSQLiteWriter":
        return self.start()

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.close()

    def _run(self) -> None:
        conn: sqlite3.Connection | None = None
        pending_commits = 0
        try:
            conn = init_db(self.db_path)
            while True:
                item = self._queue.get()
                if item is None:
                    self._queue.task_done()
                    break
                batch_id, file_path, result = item
                apply_job_result(conn, batch_id, file_path, result)
                self._written += 1
                pending_commits += 1
                if pending_commits >= self.commit_every:
                    conn.commit()
                    pending_commits = 0
                self._queue.task_done()
            if pending_commits > 0:
                conn.commit()
        except BaseException as exc:  # pragma: no cover - safety propagation
            self._error = exc
        finally:
            if conn is not None:
                conn.close()
