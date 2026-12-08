from __future__ import annotations

import hashlib
import io
import json
import pathlib
import subprocess
import tarfile
import tempfile
import unittest

from scripts.create_release_artifact import MANIFEST_NAME, build_artifact


class ReleaseArtifactTests(unittest.TestCase):
    def fixture_repo(self, root: pathlib.Path) -> str:
        subprocess.run(["git", "init", "-q", str(root)], check=True)
        subprocess.run(["git", "-C", str(root), "config", "user.name", "Fixture"], check=True)
        subprocess.run(["git", "-C", str(root), "config", "user.email", "fixture@example.invalid"], check=True)
        (root / "src/app").mkdir(parents=True)
        (root / "scripts").mkdir()
        (root / "package.json").write_text('{"name":"fixture"}\n')
        (root / "package-lock.json").write_text('{"lockfileVersion":3,"packages":{}}\n')
        (root / "src/app/page.tsx").write_text("export default function Page(){return null}\n")
        (root / "scripts/helper.py").write_text("print('safe')\n")
        (root / "supabase").mkdir()
        (root / "supabase/schema.sql").write_text("select 1;\n")
        subprocess.run(["git", "-C", str(root), "add", "package.json", "package-lock.json", "src", "scripts", "supabase"], check=True)
        subprocess.run(["git", "-C", str(root), "commit", "-qm", "fixture"], check=True)
        return subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], check=True,
                              capture_output=True, text=True).stdout.strip()

    def test_archive_matches_release_manager_manifest_and_path_contract(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary) / "repo"
            root.mkdir()
            revision = self.fixture_repo(root)
            build = root / ".next/BUILD_ID"
            build.parent.mkdir()
            build.write_text("build-fixture\n")
            output = pathlib.Path(temporary) / "out"
            result = build_artifact(root, revision, "owner/repo", "refs/heads/candidate", "7", "build-fixture", output)
            self.assertEqual(64, len(result["archive_sha256"]))
            self.assertEqual("app-" + hashlib.sha256(
                json.dumps({
                    "package-lock.json": hashlib.sha256((root / "package-lock.json").read_bytes()).hexdigest(),
                    "package.json": hashlib.sha256((root / "package.json").read_bytes()).hexdigest(),
                    "scripts/helper.py": hashlib.sha256((root / "scripts/helper.py").read_bytes()).hexdigest(),
                    "src/app/page.tsx": hashlib.sha256((root / "src/app/page.tsx").read_bytes()).hexdigest(),
                }, sort_keys=True, separators=(",", ":")).encode() + b"\n").hexdigest(), result["release_id"])
            with tarfile.open(output / "release.tar", "r:") as archive:
                names = {item.name for item in archive.getmembers()}
                self.assertIn(MANIFEST_NAME, names)
                self.assertNotIn("supabase/schema.sql", names)
                self.assertEqual(names - {MANIFEST_NAME}, {
                    "package.json", "package-lock.json", "scripts/helper.py", "src/app/page.tsx"
                })
                manifest = json.load(archive.extractfile(MANIFEST_NAME))
                self.assertEqual(4, len(manifest))

    def test_wrong_revision_is_rejected_before_output(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary) / "repo"
            root.mkdir()
            revision = self.fixture_repo(root)
            with self.assertRaisesRegex(ValueError, "does not match"):
                build_artifact(root, "0" * 40, "owner/repo", "refs/heads/candidate", "7", "build", pathlib.Path(temporary) / "out")


if __name__ == "__main__":
    unittest.main()
