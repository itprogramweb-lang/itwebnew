#!/usr/bin/python3 -I
"""Deterministic release risk classifier for the IT RMUTT hybrid deployment policy. Standard library only.

The TRUSTED copy is installed root-only on PRIMARY (/usr/local/lib/itweb-deploy/itweb_release_risk.py with
/etc/itweb-deploy/release-policy.json) and is what the deploy controller uses. The copy in the repository
(scripts/release_risk.py) only chooses which attestation job CI runs; a pull request that edits it is itself
classified MANUAL by the trusted copy, so a change can never approve itself.

Decisions (whole release):
  blocked  : a secret-like value was added, or an input is invalid. Never deployed, even when approved.
  manual   : anything that is not provably low risk. Needs the protected GitHub approval (candidate-release).
  auto     : every changed file matches an AUTO rule and passes that rule's content checks.
One manual file makes the whole release manual. Unknown paths, deletions, renames, mode changes, unparsable or
missing content, non-linear history and too many files are manual (fail-safe).
"""
from __future__ import annotations

import difflib
import fnmatch
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

DEFAULT_POLICY = Path(__file__).with_name("release-policy.json")
MAX_FILES = 250


def load_policy(path=None):
    p = Path(path) if path else DEFAULT_POLICY
    raw = p.read_bytes()
    policy = json.loads(raw)
    if policy.get("schema") != 1 or not policy.get("version"):
        raise ValueError("policy_invalid")
    policy["_sha256"] = hashlib.sha256(raw).hexdigest()
    return policy


def match(path, patterns):
    return any(fnmatch.fnmatchcase(path, pat) for pat in patterns)


def text_of(data):
    if data is None:
        return None
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return None


def added_lines(old, new):
    """Lines present in `new` and not in `old` (unified diff '+' lines), whole file when old is None."""
    if old is None:
        return new.splitlines()
    out = []
    for line in difflib.unified_diff(old.splitlines(), new.splitlines(), lineterm="", n=0):
        if line.startswith("+") and not line.startswith("+++"):
            out.append(line[1:])
    return out


IMPORT_RX = re.compile(r"""(?:^|[\s;])(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|(?:^|[\s;])import\s*['"]([^'"]+)['"]""", re.M)


def imports_of(text):
    return {a or b for a, b in IMPORT_RX.findall(text)}


def secret_hits(text, policy, kind="secret_patterns"):
    """secret_patterns: vendor-specific formats -> blocked. suspect_patterns: generic assignments -> manual review."""
    hits = []
    for name, rx in (policy.get(kind) or {}).items():
        if re.search(rx, text):
            hits.append(name)
    return hits


MAGIC = {
    "png": [b"\x89PNG\r\n\x1a\n"], "jpg": [b"\xff\xd8\xff"], "jpeg": [b"\xff\xd8\xff"], "gif": [b"GIF87a", b"GIF89a"],
    "webp": [b"RIFF"], "avif": [b"\x00\x00\x00"], "ico": [b"\x00\x00\x01\x00"],
}


def check_asset(path, new, rule):
    ext = path.rsplit(".", 1)[-1].lower()
    if new is None:
        return "content_unavailable"
    if len(new) > rule.get("max_bytes", 5 * 1024 * 1024):
        return "asset_too_large"
    if not any(new.startswith(m) for m in MAGIC.get(ext, [])):
        return "asset_type_mismatch"
    if ext == "webp" and new[8:12] != b"WEBP":
        return "asset_type_mismatch"
    if ext == "avif" and b"ftyp" not in new[:16]:
        return "asset_type_mismatch"
    return None


def check_text(path, old, new, rule, policy):
    """Diff-aware content rule for presentation source and CSS. Returns a reason when the file is NOT low risk."""
    o, n = text_of(old), text_of(new)
    if n is None or (old is not None and o is None):
        return "content_unavailable_or_binary"
    if len(new) > rule.get("max_bytes", 200_000):
        return "file_too_large"
    lines = added_lines(o, n)
    tokens = policy["token_sets"][rule["deny_tokens"]]
    for line in lines:
        low = line.lower()
        for t in tokens:
            if t.lower() in low:
                return "sensitive_construct:" + t
    if rule.get("imports"):
        allowed = set(policy["safe_imports"])
        before = imports_of(o) if o is not None else set()
        for spec in imports_of(n) - before:
            if spec in allowed or any(fnmatch.fnmatchcase(spec, a) for a in policy["safe_import_globs"]):
                continue
            return "new_import:" + spec
    return None


def classify(changes, policy, context=None):
    """changes: [{path, status: added|modified|removed|renamed|copied|changed|mode, previous_path?, old: bytes|None,
    new: bytes|None}]. context: {linear: bool, truncated: bool, ...}. Pure and deterministic."""
    context = context or {}
    files, reasons, blocked = [], [], []
    if not context.get("linear", True):
        reasons.append({"path": "*", "reason": "history_not_linear"})
    if context.get("truncated") or len(changes) > MAX_FILES:
        reasons.append({"path": "*", "reason": "too_many_files_or_truncated"})
    if not changes and not reasons:
        reasons.append({"path": "*", "reason": "no_changes_detected"})
    for ch in sorted(changes, key=lambda c: c["path"]):
        path, status = ch["path"], ch.get("status", "modified")
        rec = {"path": path, "status": status, "decision": "manual", "rule": None, "reason": None}
        for data in (ch.get("new"),):
            t = text_of(data) if data is not None else None
            if t is not None:
                hits = secret_hits("\n".join(added_lines(text_of(ch.get("old")), t)), policy)
                if hits:
                    rec.update(decision="blocked", reason="secret_like:" + ",".join(hits))
                    blocked.append(rec)
        if ch.get("patch"):
            hits = secret_hits("\n".join(l[1:] for l in ch["patch"].splitlines() if l.startswith("+")), policy)
            if hits and rec["decision"] != "blocked":
                rec.update(decision="blocked", reason="secret_like:" + ",".join(hits))
                blocked.append(rec)
        if rec["decision"] == "blocked":
            files.append(rec); continue
        added = "\n".join(added_lines(text_of(ch.get("old")), text_of(ch["new"]))) if text_of(ch.get("new")) is not None else ""
        if ch.get("patch"):
            added += "\n" + "\n".join(l[1:] for l in ch["patch"].splitlines() if l.startswith("+"))
        suspect = secret_hits(added, policy, "suspect_patterns")
        if suspect:  # looks like a credential assignment: a human must look, but it is not proof of a leaked secret
            rec.update(reason="possible_secret_review:" + ",".join(suspect), rule="secret_review")
            files.append(rec); continue
        manual = next((m for m in policy["manual_rules"] if match(path, m["paths"]) or
                       (ch.get("previous_path") and match(ch["previous_path"], m["paths"]))), None)
        if manual:
            rec.update(rule=manual["id"], reason=manual["reason"])
        elif status not in ("added", "modified", "changed"):
            rec["reason"] = "status_" + status + "_requires_review"
        else:
            rule = next((r for r in policy["auto_rules"] if match(path, r["paths"]) and not match(path, r.get("exclude", []))), None)
            if not rule:
                rec["reason"] = "unknown_path"
            else:
                rec["rule"] = rule["id"]
                why = (check_asset(path, ch.get("new"), rule) if rule["kind"] == "asset"
                       else check_text(path, ch.get("old") if status != "added" else None, ch.get("new"), rule, policy))
                if why:
                    rec["reason"] = why
                else:
                    rec["decision"] = "auto"
        files.append(rec)
    decisions = {f["decision"] for f in files}
    if "blocked" in decisions:
        decision = "blocked"
    elif reasons or "manual" in decisions or not files:
        decision = "manual"
    else:
        decision = "auto"
    for f in files:
        if f["decision"] != "auto":
            reasons.append({"path": f["path"], "reason": f["reason"], "rule": f["rule"]})
    return {"decision": decision, "policy_version": policy["version"], "policy_sha256": policy["_sha256"],
            "classifier_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
            "files": files, "reasons": reasons[:50], "file_count": len(files),
            "summary": summarize(files)}


def summarize(files):
    out = {}
    for f in files:
        key = f["decision"] + ":" + (f["rule"] or f["reason"] or "?").split(":")[0]
        out[key] = out.get(key, 0) + 1
    return out


# ----------------------------------------------------------------------------- git front-end (CI and tests)
def git(repo, *args):
    return subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True).stdout


def blob(repo, rev, path):
    try:
        return git(repo, "show", f"{rev}:{path}")
    except subprocess.CalledProcessError:
        return None


def changes_from_git(repo, base, head):
    linear = subprocess.run(["git", "-C", str(repo), "merge-base", "--is-ancestor", base, head]).returncode == 0
    raw = git(repo, "diff", "--name-status", "-M", "-z", "--no-ext-diff", base, head).split(b"\0")
    out, i = [], 0
    modes = {}
    for line in git(repo, "diff", "--raw", "-z", "--no-renames", base, head).split(b"\0:"):
        parts = line.lstrip(b":").split(b"\0")
        meta = parts[0].split()
        if len(meta) >= 5 and len(parts) > 1 and meta[0] != meta[1] and meta[0] != b"000000" and meta[1] != b"000000":
            modes[parts[1].decode()] = True
    while i < len(raw) and raw[i]:
        st = raw[i].decode()
        code = st[0]
        if code in "RC":
            prev, path = raw[i + 1].decode(), raw[i + 2].decode(); i += 3
            out.append({"path": path, "previous_path": prev, "status": "renamed" if code == "R" else "copied",
                        "old": blob(repo, base, prev), "new": blob(repo, head, path)})
            continue
        path = raw[i + 1].decode(); i += 2
        status = {"A": "added", "M": "modified", "D": "removed", "T": "mode"}.get(code, "changed_" + code)
        if modes.get(path):
            status = "mode"
        out.append({"path": path, "status": status, "old": blob(repo, base, path) if status != "added" else None,
                    "new": blob(repo, head, path) if status != "removed" else None})
    return out, {"linear": linear}


def public_result(r):
    return {k: r[k] for k in ("decision", "policy_version", "policy_sha256", "classifier_sha256", "file_count", "summary", "reasons")}


def main(argv):
    import argparse
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("base"); ap.add_argument("head")
    ap.add_argument("--repo", default=".")
    ap.add_argument("--policy")
    ap.add_argument("--github-output")
    a = ap.parse_args(argv)
    policy = load_policy(a.policy)
    if not re.fullmatch(r"[0-9a-f]{40}", a.base) or set(a.base) == {"0"}:
        result = {"decision": "manual", "policy_version": policy["version"], "policy_sha256": policy["_sha256"],
                  "classifier_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(), "file_count": 0,
                  "summary": {}, "reasons": [{"path": "*", "reason": "no_comparable_base"}]}
    else:
        changes, ctx = changes_from_git(a.repo, a.base, a.head)
        result = public_result(classify(changes, policy, ctx))
    print(json.dumps(result, indent=1, ensure_ascii=False))
    if a.github_output:
        with open(a.github_output, "a") as f:
            f.write(f"decision={result['decision']}\npolicy_version={result['policy_version']}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
