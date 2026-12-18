"""MEM-0a: what she remembers of each user, in one SQLite file (``docs/tasks/MEM-0.md``).

Four tables, every row keyed by ``user``:

* ``profile``: stable facts about the user, one sentence each. A fact that is
  overturned keeps its old text with ``superseded_at`` set and points at its
  replacement; a fact the user asks her to forget is deleted for real.
* ``sessions``: one row per conversation: times, what was said (transcript text
  only, never audio), and after consolidation a summary and her mood.
* ``todos``: things to follow up: pending, asked (she brought it up) or closed.
* ``openings``: the line she prepared for the next time, and its basis.

Times are Unix seconds. The file lives outside the repository (``AGENT_MEMORY_DB``).
"""

from __future__ import annotations

import json
import sqlite3
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS profile (
  id INTEGER PRIMARY KEY,
  user TEXT NOT NULL,
  fact TEXT NOT NULL,
  source_session TEXT,
  created_at REAL NOT NULL,
  updated_at REAL NOT NULL,
  superseded_at REAL,
  superseded_by INTEGER
);
CREATE INDEX IF NOT EXISTS profile_user ON profile(user);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user TEXT NOT NULL,
  started_at REAL NOT NULL,
  ended_at REAL,
  transcript TEXT NOT NULL DEFAULT '[]',
  summary TEXT,
  mood TEXT,
  consolidated INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user, started_at);
CREATE TABLE IF NOT EXISTS todos (
  id INTEGER PRIMARY KEY,
  user TEXT NOT NULL,
  text TEXT NOT NULL,
  due TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'asked', 'closed')),
  source_session TEXT,
  created_at REAL NOT NULL,
  updated_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS todos_user ON todos(user, status);
CREATE TABLE IF NOT EXISTS openings (
  id INTEGER PRIMARY KEY,
  user TEXT NOT NULL,
  line TEXT NOT NULL,
  basis TEXT NOT NULL,
  todo_id INTEGER,
  source_session TEXT,
  created_at REAL NOT NULL,
  used_at REAL
);
CREATE INDEX IF NOT EXISTS openings_user ON openings(user, used_at);
"""


@dataclass(frozen=True)
class Fact:
    id: int
    fact: str
    updated_at: float
    superseded_at: float | None = None
    superseded_by: int | None = None


@dataclass(frozen=True)
class Session:
    id: str
    started_at: float
    ended_at: float | None
    transcript: list[dict[str, str]]
    summary: str | None
    mood: str | None
    consolidated: bool


@dataclass(frozen=True)
class Todo:
    id: int
    text: str
    due: str | None
    """An ISO date (or date and time) in Shanghai time, if the user gave one."""
    status: str


@dataclass(frozen=True)
class Opening:
    id: int
    line: str
    basis: str
    todo_id: int | None
    created_at: float
    used_at: float | None


@dataclass
class Consolidation:
    """One session's worth of changes, written in one transaction (MEM-0b)."""

    summary: str
    mood: str
    new_facts: list[str]
    updated_facts: dict[int, str]
    forget_facts: list[int]
    new_todos: list[tuple[str, str | None]]
    close_todos: list[int]
    forget_todos: list[int]
    previous_summary: str | None = None
    """A rewrite of the last session's summary with forgotten things taken out, if needed."""
    opening: tuple[str, str, int | None] | None = None
    """Line, basis, and the todo it asks about."""
    forgotten_terms: list[str] | None = None
    """Words of what the user asked her to forget; sentences with them are dropped."""


class Store:
    def __init__(self, path: Path | str) -> None:
        self.path = Path(path)
        if str(path) != ":memory:":
            self.path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(str(path), isolation_level=None, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys = ON")
        if str(path) != ":memory:":
            self.db.execute("PRAGMA journal_mode = WAL")
        self.db.executescript(SCHEMA)

    def close(self) -> None:
        self.db.close()

    @contextmanager
    def _tx(self) -> Iterator[sqlite3.Connection]:
        self.db.execute("BEGIN IMMEDIATE")
        try:
            yield self.db
        except BaseException:
            self.db.execute("ROLLBACK")
            raise
        self.db.execute("COMMIT")

    # ---- profile ----

    def add_fact(self, user: str, fact: str, *, session: str | None = None) -> int:
        now = time.time()
        cur = self.db.execute(
            "INSERT INTO profile (user, fact, source_session, created_at, updated_at)"
            " VALUES (?, ?, ?, ?, ?)",
            (user, fact, session, now, now),
        )
        assert cur.lastrowid is not None
        return cur.lastrowid

    def supersede(self, user: str, fact_id: int, fact: str, *, session: str | None = None) -> int:
        """Replace a fact, keeping the old one with the time it was overturned."""
        with self._tx():
            return self._supersede(user, fact_id, fact, session, time.time())

    def _supersede(
        self, user: str, fact_id: int, fact: str, session: str | None, now: float
    ) -> int:
        cur = self.db.execute(
            "INSERT INTO profile (user, fact, source_session, created_at, updated_at)"
            " VALUES (?, ?, ?, ?, ?)",
            (user, fact, session, now, now),
        )
        new_id = cur.lastrowid
        assert new_id is not None
        self.db.execute(
            "UPDATE profile SET superseded_at = ?, superseded_by = ?"
            " WHERE id = ? AND user = ? AND superseded_at IS NULL",
            (now, new_id, fact_id, user),
        )
        return new_id

    def facts(self, user: str, *, history: bool = False) -> list[Fact]:
        where = "" if history else " AND superseded_at IS NULL"
        rows = self.db.execute(
            "SELECT id, fact, updated_at, superseded_at, superseded_by FROM profile"
            f" WHERE user = ?{where} ORDER BY id",
            (user,),
        ).fetchall()
        return [Fact(**dict(row)) for row in rows]

    def forget_fact(self, user: str, fact_id: int) -> bool:
        """Delete a fact and every older version of it. True if anything was deleted."""
        with self._tx():
            return self._forget_fact(user, fact_id) > 0

    def _forget_fact(self, user: str, fact_id: int) -> int:
        ids = {fact_id}
        frontier = [fact_id]
        while frontier:  # older versions point at this one through superseded_by
            marks = ",".join("?" * len(frontier))
            rows = self.db.execute(
                f"SELECT id FROM profile WHERE user = ? AND superseded_by IN ({marks})",
                (user, *frontier),
            ).fetchall()
            frontier = [row["id"] for row in rows if row["id"] not in ids]
            ids.update(frontier)
        marks = ",".join("?" * len(ids))
        cur = self.db.execute(
            f"DELETE FROM profile WHERE user = ? AND id IN ({marks})", (user, *ids)
        )
        return cur.rowcount

    # ---- sessions ----

    def start_session(self, user: str, session: str, *, at: float | None = None) -> None:
        self.db.execute(
            "INSERT INTO sessions (id, user, started_at) VALUES (?, ?, ?)",
            (session, user, at if at is not None else time.time()),
        )

    def end_session(
        self, session: str, transcript: list[dict[str, str]], *, at: float | None = None
    ) -> None:
        self.db.execute(
            "UPDATE sessions SET ended_at = ?, transcript = ? WHERE id = ?",
            (
                at if at is not None else time.time(),
                json.dumps(transcript, ensure_ascii=False),
                session,
            ),
        )

    def session(self, session: str) -> Session | None:
        row = self.db.execute("SELECT * FROM sessions WHERE id = ?", (session,)).fetchone()
        return _session(row) if row is not None else None

    def sessions(self, user: str) -> list[Session]:
        rows = self.db.execute(
            "SELECT * FROM sessions WHERE user = ? ORDER BY started_at", (user,)
        ).fetchall()
        return [_session(row) for row in rows]

    def last_session(self, user: str, *, before: str | None = None) -> Session | None:
        """The latest finished session (``before`` excludes the one going on now)."""
        row = self.db.execute(
            "SELECT * FROM sessions WHERE user = ? AND ended_at IS NOT NULL AND id != ?"
            " ORDER BY started_at DESC LIMIT 1",
            (user, before or ""),
        ).fetchone()
        return _session(row) if row is not None else None

    def last_summary(self, user: str, *, before: str | None = None) -> Session | None:
        """The latest session that has a summary."""
        row = self.db.execute(
            "SELECT * FROM sessions WHERE user = ? AND summary IS NOT NULL AND id != ?"
            " ORDER BY started_at DESC LIMIT 1",
            (user, before or ""),
        ).fetchone()
        return _session(row) if row is not None else None

    def unconsolidated(self) -> list[tuple[str, str]]:
        """Finished sessions with words in them that were never consolidated: (user, session)."""
        rows = self.db.execute(
            "SELECT user, id FROM sessions WHERE consolidated = 0 AND ended_at IS NOT NULL"
            " AND transcript != '[]' ORDER BY started_at"
        ).fetchall()
        return [(row["user"], row["id"]) for row in rows]

    def mark_consolidated(self, session: str) -> None:
        """Consolidation gave up on this one: keep only its times (MEM-0b)."""
        self.db.execute("UPDATE sessions SET consolidated = 1 WHERE id = ?", (session,))

    # ---- todos ----

    def add_todo(
        self, user: str, text: str, due: str | None = None, *, session: str | None = None
    ) -> int:
        now = time.time()
        cur = self.db.execute(
            "INSERT INTO todos (user, text, due, source_session, created_at, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (user, text, due, session, now, now),
        )
        assert cur.lastrowid is not None
        return cur.lastrowid

    def todos(self, user: str, *, status: tuple[str, ...] = ("pending",)) -> list[Todo]:
        marks = ",".join("?" * len(status))
        rows = self.db.execute(
            f"SELECT id, text, due, status FROM todos WHERE user = ? AND status IN ({marks})"
            " ORDER BY COALESCE(due, '9999'), id",
            (user, *status),
        ).fetchall()
        return [Todo(**dict(row)) for row in rows]

    def set_todo(self, user: str, todo_id: int, status: str) -> None:
        self.db.execute(
            "UPDATE todos SET status = ?, updated_at = ? WHERE id = ? AND user = ?",
            (status, time.time(), todo_id, user),
        )

    def forget_todo(self, user: str, todo_id: int) -> bool:
        cur = self.db.execute("DELETE FROM todos WHERE id = ? AND user = ?", (todo_id, user))
        return cur.rowcount > 0

    # ---- openings ----

    def add_opening(
        self,
        user: str,
        line: str,
        basis: str,
        *,
        todo_id: int | None = None,
        session: str | None = None,
        used: bool = False,
    ) -> int:
        now = time.time()
        cur = self.db.execute(
            "INSERT INTO openings (user, line, basis, todo_id, source_session, created_at, used_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            (user, line, basis, todo_id, session, now, now if used else None),
        )
        assert cur.lastrowid is not None
        return cur.lastrowid

    def next_opening(self, user: str) -> Opening | None:
        row = self.db.execute(
            "SELECT id, line, basis, todo_id, created_at, used_at FROM openings"
            " WHERE user = ? AND used_at IS NULL ORDER BY id DESC LIMIT 1",
            (user,),
        ).fetchone()
        return Opening(**dict(row)) if row is not None else None

    def use_opening(self, user: str, opening: Opening) -> None:
        """Said: mark it used, and the todo it asked about as asked."""
        with self._tx():
            now = time.time()
            self.db.execute(
                "UPDATE openings SET used_at = ? WHERE id = ? AND user = ?",
                (now, opening.id, user),
            )
            if opening.todo_id is not None:
                self.db.execute(
                    "UPDATE todos SET status = 'asked', updated_at = ?"
                    " WHERE id = ? AND user = ? AND status = 'pending'",
                    (now, opening.todo_id, user),
                )

    def recent_openings(self, user: str, limit: int = 5) -> list[str]:
        rows = self.db.execute(
            "SELECT line FROM openings WHERE user = ? AND used_at IS NOT NULL"
            " ORDER BY used_at DESC LIMIT ?",
            (user, limit),
        ).fetchall()
        return [row["line"] for row in rows]

    # ---- consolidation ----

    def apply(self, user: str, session: str, change: Consolidation) -> None:
        """Write one consolidation. Forgetting happens first and wins over everything else."""
        now = time.time()
        forget = set(change.forget_facts)
        with self._tx():
            for fact_id in forget:
                self._forget_fact(user, fact_id)
            for todo_id in change.forget_todos:
                self.db.execute("DELETE FROM todos WHERE id = ? AND user = ?", (todo_id, user))
            for fact_id, fact in change.updated_facts.items():
                if fact_id not in forget and self._is_current(user, fact_id):
                    self._supersede(user, fact_id, fact, session, now)
            for fact in change.new_facts:
                self.db.execute(
                    "INSERT INTO profile (user, fact, source_session, created_at, updated_at)"
                    " VALUES (?, ?, ?, ?, ?)",
                    (user, fact, session, now, now),
                )
            for text, due in change.new_todos:
                self.db.execute(
                    "INSERT INTO todos (user, text, due, source_session, created_at, updated_at)"
                    " VALUES (?, ?, ?, ?, ?, ?)",
                    (user, text, due, session, now, now),
                )
            for todo_id in change.close_todos:
                self.db.execute(
                    "UPDATE todos SET status = 'closed', updated_at = ? WHERE id = ? AND user = ?",
                    (now, todo_id, user),
                )
            if change.previous_summary is not None:
                last = self.last_summary(user, before=session)
                if last is not None:
                    self.db.execute(
                        "UPDATE sessions SET summary = ? WHERE id = ?",
                        (change.previous_summary, last.id),
                    )
            self.db.execute(
                "UPDATE sessions SET summary = ?, mood = ?, consolidated = 1 WHERE id = ?",
                (change.summary, change.mood, session),
            )
            if change.opening is not None:
                line, basis, asks = change.opening
                # A fresh line replaces any older unused one.
                self.db.execute(
                    "UPDATE openings SET used_at = ? WHERE user = ? AND used_at IS NULL",
                    (now, user),
                )
                self.db.execute(
                    "INSERT INTO openings (user, line, basis, todo_id, source_session, created_at)"
                    " VALUES (?, ?, ?, ?, ?, ?)",
                    (user, line, basis, asks, session, now),
                )

    def _is_current(self, user: str, fact_id: int) -> bool:
        row = self.db.execute(
            "SELECT 1 FROM profile WHERE id = ? AND user = ? AND superseded_at IS NULL",
            (fact_id, user),
        ).fetchone()
        return row is not None

    # ---- the owner's tools ----

    def users(self) -> list[tuple[str, int, float | None]]:
        """(user, sessions, last seen)."""
        rows = self.db.execute(
            "SELECT user, COUNT(*) AS n, MAX(started_at) AS last FROM sessions GROUP BY user"
            " UNION SELECT user, 0, NULL FROM profile WHERE user NOT IN (SELECT user FROM sessions)"
        ).fetchall()
        return [(row["user"], row["n"], row["last"]) for row in rows]

    def clear(self, user: str) -> int:
        """Forget everything about one user. Returns the rows deleted."""
        total = 0
        with self._tx():
            for table in ("profile", "sessions", "todos", "openings"):
                total += self.db.execute(f"DELETE FROM {table} WHERE user = ?", (user,)).rowcount
        return total


def _session(row: sqlite3.Row) -> Session:
    return Session(
        id=row["id"],
        started_at=row["started_at"],
        ended_at=row["ended_at"],
        transcript=json.loads(row["transcript"] or "[]"),
        summary=row["summary"],
        mood=row["mood"],
        consolidated=bool(row["consolidated"]),
    )
