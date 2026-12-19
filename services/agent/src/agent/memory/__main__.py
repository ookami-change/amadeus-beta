"""The owner's memory tool (MEM-0a).

    python -m agent.memory users
    python -m agent.memory show <user>
    python -m agent.memory forget <user> fact|todo <id>
    python -m agent.memory clear <user> --yes

The file is ``AGENT_MEMORY_DB`` (or ``--db``).
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

from agent import cast
from agent.memory.recall import local, remembered, when
from agent.memory.store import Store
from agent.settings import Settings, load_dotenv


def main() -> None:
    load_dotenv()
    parser = argparse.ArgumentParser(prog="python -m agent.memory", description=__doc__)
    parser.add_argument("--db", type=Path, help="default: AGENT_MEMORY_DB")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("users", help="who she remembers")
    show = sub.add_parser("show", help="everything about one user")
    show.add_argument("user")
    show.add_argument("--prompt", action="store_true", help="the block she would get now")
    show.add_argument(
        "--persona",
        default=cast.DEFAULT_PERSONA,
        help="whose words the block uses (店长 or 对方)",
    )
    forget = sub.add_parser("forget", help="delete one fact or todo")
    forget.add_argument("user")
    forget.add_argument("kind", choices=["fact", "todo"])
    forget.add_argument("id", type=int)
    clear = sub.add_parser("clear", help="delete everything about one user")
    clear.add_argument("user")
    clear.add_argument("--yes", action="store_true", help="really")
    args = parser.parse_args()

    path = args.db or Settings.from_environ().memory_db
    if not path.exists():
        sys.exit(f"no memory file at {path}")
    store = Store(path)
    if args.command == "users":
        for user, sessions, last in store.users():
            seen = when(local(last)) if last else "-"
            print(f"{user}\t{sessions} sessions\tlast {seen}")
    elif args.command == "show":
        if args.prompt:
            address = cast.load(args.persona, knowledge=False).address
            print(remembered(store, args.user, now=time.time(), address=address))
            return
        print("事实：")
        for fact in store.facts(args.user, history=True):
            old = f"  (被 {fact.superseded_by} 推翻)" if fact.superseded_at else ""
            print(f"  [{fact.id}] {fact.fact}{old}")
        print("待续：")
        for todo in store.todos(args.user, status=("pending", "asked", "closed")):
            print(f"  [{todo.id}] {todo.text}  {todo.due or ''}  {todo.status}")
        print("会话：")
        for row in store.sessions(args.user):
            turns = sum(1 for entry in row.transcript if entry.get("role") == "user")
            print(f"  {row.id}  {when(local(row.started_at))}  {turns} 轮  {row.summary or ''}")
        opening = store.next_opening(args.user)
        print(f"下次开场：{opening.line if opening else '（没有）'}")
    elif args.command == "forget":
        done = (
            store.forget_fact(args.user, args.id)
            if args.kind == "fact"
            else store.forget_todo(args.user, args.id)
        )
        print("deleted" if done else "not found")
    elif args.command == "clear":
        if not args.yes:
            sys.exit("this deletes everything about the user; add --yes")
        print(f"deleted {store.clear(args.user)} rows")


if __name__ == "__main__":
    main()
