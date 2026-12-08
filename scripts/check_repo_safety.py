#!/usr/bin/env python3
"""Fail-closed tracked-file and placeholder checks for the public source repository."""

from __future__ import annotations

import pathlib
import re
import subprocess
import sys


BLOCKED_DIRS = {
    "_migration_backup",
    "migration-backups",
    ".vercel",
}
BLOCKED_SUFFIXES = {
    ".pem", ".key", ".p12", ".pfx", ".dump", ".pgdump", ".backup", ".bak",
    ".gpg", ".pgpass",
}
SAFE_ENV_EXAMPLES = {".env.example", ".env.sample"}
PLACEHOLDER_WORDS = (
    "example", "placeholder", "change_me", "changeme", "your_", "your-", "dummy",
    "test", "replace", "xxx", "not-a-credential", "${", "<", "none", "null",
)
SECRET_ASSIGNMENT = re.compile(
    r"(?im)^[ \t]*(?:export[ \t]+)?([A-Z][A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PRIVATE_KEY|SERVICE_ROLE|DATABASE_URL|API_KEY)[A-Z0-9_]*)[ \t]*=[ \t]*([^#\r\n]+)"
)
SECRET_MARKERS = (
    re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"\bgh[pousr]_[A-Za-z0-9_]{20,}\b"),
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b"),
    re.compile(r"\bsb_secret_[A-Za-z0-9_-]{16,}\b"),
)


def tracked_paths(root: pathlib.Path) -> list[pathlib.Path]:
    proc = subprocess.run(
        ["git", "ls-files", "-z"], cwd=root, check=True, stdout=subprocess.PIPE
    )
    return [root / item for item in proc.stdout.decode().split("\0") if item]


def placeholder(value: str) -> bool:
    cleaned = value.split("#", 1)[0].strip().strip("\"'")
    return not cleaned or any(word in cleaned.lower() for word in PLACEHOLDER_WORDS)


def check_paths(root: pathlib.Path, paths: list[pathlib.Path]) -> list[str]:
    problems: list[str] = []
    for path in paths:
        rel = path.relative_to(root).as_posix()
        parts = pathlib.PurePosixPath(rel).parts
        if path.is_symlink():
            problems.append(f"{rel}: symlink is not allowed in source archive")
            continue
        if any(part in BLOCKED_DIRS for part in parts):
            problems.append(f"{rel}: restricted artifact directory")
            continue
        if any(part.lower().endswith(tuple(BLOCKED_SUFFIXES)) for part in parts):
            problems.append(f"{rel}: sensitive key, backup, or dump file")
            continue
        if any(part.lower().startswith(".env") for part in parts) and path.name not in SAFE_ENV_EXAMPLES:
            problems.append(f"{rel}: environment file")
            continue
        if rel.startswith("supabase/volumes/") or rel.startswith("supabase/.branches/"):
            problems.append(f"{rel}: runtime Supabase state")
            continue
        try:
            content = path.read_bytes()
        except OSError:
            problems.append(f"{rel}: unreadable tracked file")
            continue
        text = content.decode("utf-8", "ignore")
        if any(pattern.search(text) for pattern in SECRET_MARKERS):
            problems.append(f"{rel}: credential marker detected")
            continue
        for match in SECRET_ASSIGNMENT.finditer(text):
            if not placeholder(match.group(2)):
                problems.append(f"{rel}: non-placeholder value assigned to {match.group(1)}")
                break
    return problems


def main() -> int:
    root = pathlib.Path(__file__).resolve().parents[1]
    problems = check_paths(root, tracked_paths(root))
    if problems:
        print("Repository safety checks failed:")
        for item in problems:
            print(f"- {item}")
        return 1
    print("Repository safety checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
