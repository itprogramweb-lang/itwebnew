#!/usr/bin/python3 -I
"""Acceptance tests for the hybrid release classifier: normal and adversarial cases on a real temporary git repo."""
import os, subprocess, sys, tempfile, unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import release_risk as rr  # noqa: E402

PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 64
PAGE = '''import Link from "next/link";
import { getNews } from "@/backend/services/news";

export default async function AboutPage() {
  const rows = await getNews();
  return <main><h1>เกี่ยวกับสาขา</h1><p>ข้อความเดิม</p><Link href="/news">ข่าว</Link>{rows.length}</main>;
}
'''


class Repo:
    def __init__(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.p = Path(self.tmp.name)
        self.git("init", "-q", "-b", "candidate")
        self.git("config", "user.email", "t@example.invalid"); self.git("config", "user.name", "t")
        self.write("package.json", '{"name":"x"}\n')
        self.write("src/frontend/public/about/AboutPage.tsx", PAGE)
        self.write("src/app/globals.css", "body { color: #111; }\n")
        self.write("src/lib/auth.ts", "export const x = 1;\n")
        self.write("public/logo.png", PNG)
        self.base = self.commit("base")

    def git(self, *a):
        return subprocess.run(["git", "-C", str(self.p), *a], check=True, capture_output=True).stdout.decode().strip()

    def write(self, path, content):
        f = self.p / path
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(content if isinstance(content, bytes) else content.encode())

    def commit(self, msg):
        self.git("add", "-A"); self.git("commit", "-q", "--allow-empty", "-m", msg)
        return self.git("rev-parse", "HEAD")

    def classify(self, base=None, head="HEAD"):
        head = self.git("rev-parse", head)
        changes, ctx = rr.changes_from_git(self.p, base or self.base, head)
        return rr.classify(changes, rr.load_policy(), ctx)


class T(unittest.TestCase):
    def setUp(self):
        self.r = Repo()

    def tearDown(self):
        self.r.tmp.cleanup()

    def edit_page(self, old, new):
        f = self.r.p / "src/frontend/public/about/AboutPage.tsx"
        f.write_text(f.read_text().replace(old, new))

    def test_low_risk_text_change_is_auto(self):
        self.edit_page("ข้อความเดิม", "ข้อความใหม่ที่ถูกต้อง")
        self.r.commit("text")
        self.assertEqual(self.r.classify()["decision"], "auto")

    def test_css_and_image_are_auto(self):
        self.r.write("src/app/globals.css", "body { color: #222; }\n")
        self.r.write("public/hero/new.png", PNG)
        self.r.commit("css+img")
        self.assertEqual(self.r.classify()["decision"], "auto")

    def test_sensitive_frontend_change_is_manual(self):
        for snippet in ('<div dangerouslySetInnerHTML={{__html: x}} />', 'fetch("https://evil.example")', "process.env.SECRET",
                        "localStorage.setItem('a','b')", '<form action="/x">', "window.location = 'x'"):
            with self.subTest(snippet=snippet):
                self.r.git("reset", "-q", "--hard", self.r.base)
                self.edit_page("<p>ข้อความเดิม</p>", "<p>ข้อความเดิม</p>" + snippet)
                self.r.commit("sensitive")
                self.assertEqual(self.r.classify()["decision"], "manual")

    def test_new_import_is_manual(self):
        self.edit_page('import Link from "next/link";', 'import Link from "next/link";\nimport { admin } from "@/frontend/dashboard/x";')
        self.r.commit("import")
        res = self.r.classify()
        self.assertEqual(res["decision"], "manual")

    def test_sql_auth_rls_dependency_workflow_classifier_are_manual(self):
        cases = {"supabase/migrations/1_x.sql": "alter table t enable row level security;",
                 "database/rls.sql": "create policy p on t for select using (true);",
                 "src/lib/auth.ts": "export const x = 2;\n", "src/app/login/page.tsx": "export default 1",
                 "package-lock.json": "{}", ".github/workflows/deploy-candidate.yml": "on: push",
                 "scripts/release_risk.py": "# loosen", "scripts/release-policy.json": "{}",
                 "src/app/api/news/route.ts": "export const GET = 1", "next.config.js": "module.exports={}"}
        for path, content in cases.items():
            with self.subTest(path=path):
                self.r.git("reset", "-q", "--hard", self.r.base)
                self.r.write(path, content)
                self.r.commit(path)
                self.assertEqual(self.r.classify()["decision"], "manual")

    def test_mixed_change_is_manual(self):
        self.edit_page("ข้อความเดิม", "ข้อความใหม่")
        self.r.write("src/lib/auth.ts", "export const x = 3;\n")
        self.r.commit("mixed")
        res = self.r.classify()
        self.assertEqual(res["decision"], "manual")
        self.assertTrue(any(x["path"] == "src/lib/auth.ts" for x in res["reasons"]))

    def test_unknown_path_is_manual(self):
        self.r.write("weird/new-dir/file.bin", b"\x00\x01")
        self.r.commit("unknown")
        res = self.r.classify()
        self.assertEqual(res["decision"], "manual")
        self.assertEqual(res["reasons"][0]["reason"], "unknown_path")

    def test_delete_rename_mode_are_manual(self):
        self.r.git("rm", "-q", "public/logo.png"); self.r.commit("delete")
        self.assertEqual(self.r.classify()["decision"], "manual")
        self.r.git("reset", "-q", "--hard", self.r.base)
        self.r.git("mv", "src/frontend/public/about/AboutPage.tsx", "src/frontend/public/about/About2.tsx"); self.r.commit("rename")
        self.assertEqual(self.r.classify()["decision"], "manual")
        self.r.git("reset", "-q", "--hard", self.r.base)
        os.chmod(self.r.p / "src/app/globals.css", 0o755); self.r.commit("mode")
        self.assertEqual(self.r.classify()["decision"], "manual")

    def test_svg_and_fake_image_are_manual(self):
        self.r.write("public/x.svg", "<svg onload='alert(1)'/>"); self.r.commit("svg")
        self.assertEqual(self.r.classify()["decision"], "manual")
        self.r.git("reset", "-q", "--hard", self.r.base)
        self.r.write("public/x.png", "<html><script>alert(1)</script>"); self.r.commit("fake png")
        self.assertEqual(self.r.classify()["decision"], "manual")

    def test_css_external_url_is_manual(self):
        self.r.write("src/app/globals.css", "body { background: url(https://tracker.example/p.gif); }\n"); self.r.commit("css url")
        self.assertEqual(self.r.classify()["decision"], "manual")

    def test_secret_is_blocked_even_in_low_risk_file(self):
        self.edit_page("ข้อความเดิม", "ghp_" + "a" * 36)
        self.r.commit("secret")
        self.assertEqual(self.r.classify()["decision"], "blocked")

    def test_env_var_names_are_not_secrets_and_generic_assignments_need_review(self):
        self.r.write("src/lib/names.ts", 'export const env = { api_key: "BREVO_API_KEY", channel_secret: "LINE_LOGIN_CHANNEL_SECRET" };\n')
        self.r.commit("env names")
        res = self.r.classify()
        self.assertEqual(res["decision"], "manual")
        self.assertNotIn("blocked", {f["decision"] for f in res["files"]})
        self.r.git("reset", "-q", "--hard", self.r.base)
        self.edit_page("ข้อความเดิม", 'ข้อความเดิม{/* password = "hunter2hunter2xx" */}')
        self.r.commit("assignment")
        res = self.r.classify()
        self.assertEqual(res["decision"], "manual")
        self.assertTrue(any(str(x["reason"]).startswith("possible_secret_review") for x in res["reasons"]))

    def test_multiple_commits_and_merge_use_net_diff(self):
        self.edit_page("ข้อความเดิม", "ข้อความ A"); self.r.commit("c1")
        self.r.git("switch", "-q", "-c", "feat", self.r.base)
        self.r.write("src/app/globals.css", "body { color: #333; }\n"); self.r.commit("c2")
        self.r.git("switch", "-q", "candidate"); self.r.git("merge", "-q", "--no-ff", "-m", "Merge pull request #99", "feat")
        self.assertEqual(self.r.classify()["decision"], "auto")

    def test_reverted_high_risk_change_nets_to_low_risk(self):
        self.r.write("src/lib/auth.ts", "export const x = 9;\n"); self.r.commit("risky")
        self.r.git("revert", "--no-edit", "HEAD")
        self.edit_page("ข้อความเดิม", "ข้อความ B"); self.r.commit("text")
        self.assertEqual(self.r.classify()["decision"], "auto")

    def test_non_linear_history_rollback_is_manual(self):
        self.edit_page("ข้อความเดิม", "ข้อความ C"); new = self.r.commit("c")
        # production is ahead of the proposed head (rollback / force push): base is not an ancestor of head
        changes, ctx = rr.changes_from_git(self.r.p, new, self.r.base)
        self.assertFalse(ctx["linear"])
        self.assertEqual(rr.classify(changes, rr.load_policy(), ctx)["decision"], "manual")

    def test_empty_or_unknown_base(self):
        self.assertEqual(rr.classify([], rr.load_policy(), {})["decision"], "manual")

    def test_too_many_files_is_manual(self):
        changes = [{"path": f"public/p{i}.png", "status": "added", "new": PNG} for i in range(rr.MAX_FILES + 1)]
        self.assertEqual(rr.classify(changes, rr.load_policy(), {})["decision"], "manual")

    def test_result_is_bound_to_policy_and_classifier(self):
        self.edit_page("ข้อความเดิม", "ข้อความ D"); self.r.commit("d")
        res = self.r.classify()
        self.assertEqual(len(res["policy_sha256"]), 64)
        self.assertEqual(len(res["classifier_sha256"]), 64)
        self.assertEqual(res["policy_version"], rr.load_policy()["version"])

    def test_deterministic(self):
        self.edit_page("ข้อความเดิม", "ข้อความ E"); self.r.commit("e")
        self.assertEqual(self.r.classify(), self.r.classify())


if __name__ == "__main__":
    unittest.main()
