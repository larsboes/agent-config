"""Run lint-edit on planted defects in a throwaway git repository."""

import json
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parent / "lint-edit"


def run(*args, stdin=""):
    return subprocess.run([SCRIPT, *args], input=stdin, capture_output=True, text=True)


class LintEdit(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        subprocess.run(["git", "init", "-q", self.dir], check=True)

    def write(self, name, text):
        path = self.dir / name
        path.write_text(text)
        return str(path)

    def test_reports_planted_defects(self):
        for name, text, linter in (
            ("a.py", "import os\n", "ruff"),
            ("s.sh", "#!/bin/bash\necho $1\n", "shellcheck"),
            (
                "n.md",
                "This is " + "te" + "h note.\n",
                "typos",
            ),  # split so the repo typos check passes
        ):
            with self.subTest(name=name):
                result = run("file", self.write(name, text))
                self.assertEqual(result.returncode, 1)
                self.assertIn(f"{linter}:", result.stdout)

    def test_clean_file_and_file_outside_a_repo_pass(self):
        self.assertEqual(run("file", self.write("ok.py", "x = 1\n")).returncode, 0)
        with tempfile.NamedTemporaryFile("w", suffix=".py") as f:
            f.write("import os\n")
            f.flush()
            self.assertEqual(run("file", f.name).returncode, 0)

    def test_claude_mode_blocks_with_findings(self):
        event = json.dumps(
            {"tool_input": {"file_path": self.write("b.py", "import os\n")}}
        )
        self.assertEqual(
            json.loads(run("claude", stdin=event).stdout)["decision"], "block"
        )
        clean = json.dumps({"tool_input": {"file_path": self.write("c.py", "x = 1\n")}})
        self.assertEqual(run("claude", stdin=clean).stdout, "")


if __name__ == "__main__":
    unittest.main()
