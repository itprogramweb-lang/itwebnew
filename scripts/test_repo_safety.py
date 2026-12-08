from __future__ import annotations

import pathlib
import tempfile
import unittest

from scripts.check_repo_safety import check_paths


class RepositorySafetyTests(unittest.TestCase):
    def run_case(self, files: dict[str, str]) -> list[str]:
        with tempfile.TemporaryDirectory() as temp:
            root = pathlib.Path(temp)
            paths = []
            for name, content in files.items():
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content)
                paths.append(path)
            return check_paths(root, paths)

    def test_supabase_schema_and_placeholder_env_example_are_allowed(self):
        problems = self.run_case({
            "supabase/schema.sql": "CREATE TABLE fixture(id integer);",
            ".env.example": "SUPABASE_SERVICE_ROLE_KEY=your-placeholder\nDATABASE_URL=\n",
        })
        self.assertEqual([], problems)

    def test_real_environment_files_are_rejected(self):
        self.assertTrue(self.run_case({".env.production": "KEY=value"}))

    def test_non_placeholder_secret_assignment_in_example_is_rejected(self):
        value = "sb_secret_" + "abcdef0123456789"
        self.assertTrue(self.run_case({".env.example": f"SUPABASE_SERVICE_ROLE_KEY={value}"}))

    def test_private_key_and_database_dump_are_rejected(self):
        marker = "-----BEGIN " + "PRIVATE KEY-----"
        self.assertTrue(self.run_case({"keys/server.pem": marker}))
        self.assertTrue(self.run_case({"db/latest.dump": "fixture"}))

    def test_runtime_supabase_state_is_rejected_but_migrations_are_allowed(self):
        self.assertTrue(self.run_case({"supabase/volumes/db/data": "fixture"}))
        self.assertEqual([], self.run_case({"supabase/migrations/001.sql": "SELECT 1;"}))


if __name__ == "__main__":
    unittest.main()
