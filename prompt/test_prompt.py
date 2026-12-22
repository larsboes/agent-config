"""Run: python3 -m unittest prompt/test_prompt.py"""

import importlib.machinery
import importlib.util
import shutil
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

_path = str(Path(__file__).resolve().parent / "prompt")
_loader = importlib.machinery.SourceFileLoader("prompt_tool", _path)
_spec = importlib.util.spec_from_loader("prompt_tool", _loader)
prompt = importlib.util.module_from_spec(_spec)
_loader.exec_module(prompt)

EXAMPLE = Path(__file__).resolve().parent.parent / "example"


class Profile(unittest.TestCase):
    def setUp(self):
        prompt.OVERLAY = Path(tempfile.mkdtemp())
        shutil.copytree(EXAMPLE / "prompt", prompt.OVERLAY / "prompt")
        self.profile = prompt.OVERLAY / "prompt/profile.md"
        self.profile.write_text("## About me\n\n- Fact.\n")

    def test_unreviewed_profile_is_due(self):
        review = prompt.profile_review()
        self.assertIsNone(review["reviewed"])
        self.assertTrue(review["due"])

    def test_save_marks_today_and_render_hides_the_mark(self):
        prompt.save_profile(
            "<!-- reviewed: 2020-01-01 -->\n## About me\n\n- New fact.\n"
        )
        text = self.profile.read_text()
        self.assertEqual(text.count("reviewed:"), 1)
        self.assertTrue(
            text.startswith(f"<!-- reviewed: {date.today().isoformat()} -->\n")
        )
        self.assertEqual(
            prompt.source_text(self.profile), "## About me\n\n- New fact.\n"
        )
        self.assertFalse(prompt.profile_review()["due"])
        self.assertNotIn("reviewed:", prompt.render_web())

    def test_old_review_is_due(self):
        old = date.today() - timedelta(days=prompt.PROFILE_REVIEW_DAYS)
        self.profile.write_text(f"<!-- reviewed: {old.isoformat()} -->\n## About me\n")
        self.assertTrue(prompt.profile_review()["due"])


class Overlay(unittest.TestCase):
    def test_web_prints_the_named_preferences_of_the_example(self):
        prompt.OVERLAY = EXAMPLE
        text = prompt.render_web()
        self.assertIn("## About me", text)
        self.assertIn("**language:**", text)
        self.assertNotIn("**python_deps:**", text)

    def test_without_an_overlay_only_the_general_text_remains(self):
        prompt.OVERLAY = Path(tempfile.mkdtemp())
        text = prompt.render("claude")
        self.assertIn("# Global instructions", text)
        self.assertNotIn("## About me", text)
        self.assertNotIn("{{repo}}", text)
        with self.assertRaises(SystemExit):
            prompt.save_profile("x")

    def test_overlay_adds_and_replaces_files_in_order(self):
        prompt.OVERLAY = Path(tempfile.mkdtemp())
        folder = prompt.OVERLAY / "prompt"
        folder.mkdir()
        (folder / "claude.part.md").write_text("MY PART\n")
        (folder / "project.md").write_text("MY PROJECTS\n")
        text = prompt.render("claude")
        self.assertLess(text.index("MY PART"), text.index("MY PROJECTS"))
        self.assertNotIn("WebFetch", text)
        self.assertIn("web_search", prompt.render("pi"))


if __name__ == "__main__":
    unittest.main()
