#!/usr/bin/env python3
"""Create the bounded source tar format consumed by the installed release manager."""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import pathlib
import re
import subprocess
import tarfile
import tempfile


MAX_SOURCE = 128 * 1024**2
ROOT_FILES = {
    "package.json", "package-lock.json", "next-env.d.ts", "next.config.js",
    "next.config.mjs", "next.config.ts", "tsconfig.json", "eslint.config.mjs",
    "tailwind.config.ts", "postcss.config.js", "postcss.config.mjs",
}
ROOT_DIRECTORIES = {"src", "public", "scripts"}
MANIFEST_NAME = "RELEASE-MANIFEST.json"


def run_git(root: pathlib.Path, *args: str) -> bytes:
    return subprocess.run(
        ["git", *args], cwd=root, check=True, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    ).stdout


def source_path(name: str) -> None:
    parts = name.split("/")
    valid = (
        len(parts) <= 40 and "\\" not in name and
        all(part and len(part.encode()) <= 255 and not part.startswith(".")
            and all(32 <= ord(char) != 127 for char in part) for part in parts) and
        ((len(parts) == 1 and name in ROOT_FILES) or
         (len(parts) > 1 and parts[0] in ROOT_DIRECTORIES))
    )
    if not valid:
        raise ValueError(f"unsupported release source path: {name}")


def tracked_blobs(root: pathlib.Path, revision: str) -> list[tuple[str, str, int]]:
    entries = run_git(root, "ls-tree", "-r", "-z", "--full-tree", revision)
    selected: list[tuple[str, str, int]] = []
    for record in entries.split(b"\0"):
        if not record:
            continue
        metadata, raw_name = record.split(b"\t", 1)
        mode, kind, oid = metadata.decode("ascii").split()
        name = raw_name.decode("utf-8")
        if not (name in ROOT_FILES or name.split("/", 1)[0] in ROOT_DIRECTORIES):
            continue
        source_path(name)
        if kind != "blob" or mode not in {"100644", "100755"}:
            raise ValueError(f"unsupported release object: {name}")
        selected.append((name, oid, 0o755 if mode == "100755" else 0o644))
    selected.sort(key=lambda item: item[0])
    names = [item[0] for item in selected]
    if len(names) != len(set(names)) or not {"package.json", "package-lock.json"} <= set(names):
        raise ValueError("release source structure")
    if not any(name.startswith("src/app/") for name in names):
        raise ValueError("release application source missing")
    if len(names) > 20_000:
        raise ValueError("release entry limit")
    return selected


def build_artifact(root: pathlib.Path, revision: str, repository: str,
                   ref: str, run_id: str, build_id: str,
                   output: pathlib.Path) -> dict[str, object]:
    head = run_git(root, "rev-parse", "HEAD").decode().strip()
    if not re.fullmatch(r"[0-9a-f]{40}", revision) or head != revision:
        raise ValueError("release revision does not match checked out HEAD")
    if not repository or not ref or not run_id or not build_id or "\n" in build_id:
        raise ValueError("release provenance is incomplete")

    files: dict[str, bytes] = {}
    modes: dict[str, int] = {}
    total = 0
    for name, oid, mode in tracked_blobs(root, revision):
        content = run_git(root, "cat-file", "blob", oid)
        total += len(content)
        if total > MAX_SOURCE:
            raise ValueError("release source size limit")
        files[name] = content
        modes[name] = mode

    manifest = (json.dumps(
        {name: hashlib.sha256(content).hexdigest() for name, content in sorted(files.items())},
        sort_keys=True, separators=(",", ":"),
    ) + "\n").encode()
    release_id = "app-" + hashlib.sha256(manifest).hexdigest()
    output.mkdir(parents=True, exist_ok=True)
    if (output / "release.tar").exists() or (output / "release-provenance.json").exists():
        raise ValueError("release output already exists")
    with tempfile.TemporaryDirectory(dir=output) as temporary:
        temporary_path = pathlib.Path(temporary)
        archive_tmp = temporary_path / "release.tar"
        with tarfile.open(archive_tmp, "w", format=tarfile.PAX_FORMAT) as archive:
            for name, content in files.items():
                info = tarfile.TarInfo(name)
                info.size = len(content)
                info.mode = modes[name]
                info.uid = info.gid = 0
                info.uname = info.gname = ""
                info.mtime = 0
                archive.addfile(info, io.BytesIO(content))
            info = tarfile.TarInfo(MANIFEST_NAME)
            info.size = len(manifest)
            info.mode = 0o644
            info.uid = info.gid = 0
            info.uname = info.gname = ""
            info.mtime = 0
            archive.addfile(info, io.BytesIO(manifest))
        if archive_tmp.stat().st_size > MAX_SOURCE:
            raise ValueError("release archive size limit")
        archive_hash = hashlib.sha256(archive_tmp.read_bytes()).hexdigest()
        provenance = {
            "repository": repository,
            "commit_sha": revision,
            "ref": ref,
            "run_id": run_id,
            "build_id": build_id,
            "release_id": release_id,
            "source_manifest_sha256": hashlib.sha256(manifest).hexdigest(),
            "archive_name": "release.tar",
            "archive_sha256": archive_hash,
            "source_file_count": len(files),
            "source_bytes": total,
        }
        provenance_tmp = temporary_path / "release-provenance.json"
        provenance_tmp.write_text(json.dumps(provenance, indent=2, sort_keys=True) + "\n")
        os.replace(archive_tmp, output / "release.tar")
        os.replace(provenance_tmp, output / "release-provenance.json")
    return provenance


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=pathlib.Path, default=pathlib.Path.cwd())
    parser.add_argument("--revision", required=True)
    parser.add_argument("--repository", required=True)
    parser.add_argument("--ref", required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--build-id-file", type=pathlib.Path, required=True)
    parser.add_argument("--output", type=pathlib.Path, required=True)
    args = parser.parse_args()
    try:
        result = build_artifact(
            args.root.resolve(), args.revision, args.repository, args.ref,
            args.run_id, args.build_id_file.read_text().strip(), args.output.resolve(),
        )
    except (OSError, UnicodeError, ValueError, subprocess.SubprocessError, tarfile.TarError) as error:
        print(f"release artifact creation failed: {error}")
        return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
