"""./install and ./check against a temporary home folder. Nothing touches the real one."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent
# These two need a download first; the tests skip them so that they run offline.
SKIP = ["pi-web-access", "modern-web-guidance"]


def files(folder):
    """Every path below folder with its link target or content, to compare two states."""
    return {
        str(p.relative_to(folder)): os.readlink(p)
        if p.is_symlink()
        else p.read_text()
        if p.is_file()
        else None
        for p in folder.rglob("*")
    }


class Install(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.tmp)
        self.home = self.tmp / "home"
        self.home.mkdir()
        self.overlay = self.tmp / "overlay"
        self.overlay.mkdir()
        self.write_overlay(skip=SKIP)
        bin_folder = self.tmp / "bin"
        bin_folder.mkdir()
        (bin_folder / "bun").write_text("#!/bin/sh\n")
        (bin_folder / "bun").chmod(0o755)
        self.env = {
            "HOME": str(self.home),
            "PATH": f"{bin_folder}:{self.home}/.local/bin:{Path(sys.executable).parent}:/usr/bin:/bin",
            "PYTHONDONTWRITEBYTECODE": "1",
            "AGENT_CONFIG_PRIVATE": str(self.overlay),
        }

    def write_overlay(self, **data):
        (self.overlay / "install.json").write_text(json.dumps(data))

    def run_tool(self, tool, *args):
        return subprocess.run(
            [ROOT / tool, *args], env=self.env, capture_output=True, text=True
        )

    def install(self, *args):
        result = self.run_tool("install", *args)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def refuse(self, text, *args):
        """The installer names the conflict and leaves the home folder as it was."""
        before = files(self.home)
        result = self.run_tool("install", *args)
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertIn(text, result.stderr)
        self.assertEqual(files(self.home), before)

    def test_dry_run_changes_nothing(self):
        self.assertIn("would link", self.install("--dry-run"))
        self.assertEqual(files(self.home), {})

    def test_install_then_check_then_install_again(self):
        self.assertEqual(self.run_tool("check").returncode, 1)
        self.install()
        for link, source in {
            ".local/bin/council": "council/council",
            ".pi/agent/extensions/review.ts": "pi/review.ts",
            ".pi/agent/extensions/pi-questions": "pi/pi-questions",
            ".claude/skills/wrap-up": "skills/wrap-up",
            ".agents/skills/wrap-up": "skills/wrap-up",
        }.items():
            self.assertEqual((self.home / link).resolve(), ROOT / source)
        settings = json.loads((self.home / ".claude/settings.json").read_text())
        self.assertEqual(
            set(settings["hooks"]),
            {"SessionStart", "Stop", "PreToolUse", "PostToolUse"},
        )
        self.assertNotIn("{", settings["statusLine"]["command"])
        for prompt in (".claude/CLAUDE.md", ".pi/agent/AGENTS.md", ".gemini/GEMINI.md"):
            self.assertIn("# Global instructions", (self.home / prompt).read_text())
        check = self.run_tool("check", "--json")
        self.assertEqual(check.returncode, 0, check.stdout)
        self.assertTrue(all(row["ok"] for row in json.loads(check.stdout)))
        before = files(self.home)
        self.assertIn("nothing to do", self.install())
        self.assertEqual(files(self.home), before)

    def test_one_agent_leaves_the_others_alone(self):
        self.install("claude")
        self.assertTrue((self.home / ".claude/skills/council").is_symlink())
        self.assertFalse((self.home / ".pi").exists())
        self.assertFalse((self.home / ".gemini").exists())
        self.assertFalse((self.home / ".agents").exists())

    def test_keeps_other_settings_and_saves_a_copy(self):
        path = self.home / ".claude/settings.json"
        path.parent.mkdir()
        mine = {
            "model": "x",
            "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "mine"}]}]},
        }
        path.write_text(json.dumps(mine))
        path.chmod(0o600)
        self.install("claude")
        settings = json.loads(path.read_text())
        self.assertEqual(settings["model"], "x")
        self.assertEqual(settings["hooks"]["Stop"][0], mine["hooks"]["Stop"][0])
        self.assertEqual(len(settings["hooks"]["Stop"]), 2)
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        backup = path.with_name("settings.json.before-agent-config")
        self.assertEqual(json.loads(backup.read_text()), mine)

    def test_refuses_files_and_links_it_did_not_create(self):
        skills = self.home / ".claude/skills"
        (skills / "council").mkdir(parents=True)
        self.refuse("exists and is not a link", "claude")
        (skills / "council").rmdir()
        (skills / "council").symlink_to(self.tmp)
        self.refuse(f"links to {self.tmp}", "claude")

    def test_refuses_a_hand_written_prompt(self):
        path = self.home / ".pi/agent/AGENTS.md"
        path.parent.mkdir(parents=True)
        path.write_text("My rules.\n")
        self.refuse("is not generated by this repository", "pi")

    def test_refuses_conflicting_hooks(self):
        path = self.home / ".claude/settings.json"
        path.parent.mkdir()
        other = "/elsewhere/lint-edit/lint-edit claude"
        for settings, text in (
            (
                {"statusLine": {"type": "command", "command": "mine"}},
                "already sets statusLine",
            ),
            (
                {
                    "hooks": {
                        "PostToolUse": [
                            {"matcher": "Edit", "hooks": [{"command": other}]}
                        ]
                    }
                },
                "already runs another copy",
            ),
            ({"disableAllHooks": True}, "disableAllHooks"),
        ):
            path.write_text(json.dumps(settings))
            self.refuse(text, "claude")
        path.write_text("{")
        self.refuse("not valid JSON", "claude")

    def test_reports_missing_setup(self):
        self.write_overlay()
        result = self.run_tool("install", "--dry-run")
        missing = [
            name
            for name, path in (
                ("pi-web-access", "pi/pi-web-access/node_modules"),
                ("modern-web-guidance", "skills/modern-web-guidance/guides"),
            )
            if not (ROOT / path).exists()
        ]
        for name in missing:
            self.assertIn(f"{name} is not set up", result.stderr)
        self.assertEqual(result.returncode, int(bool(missing)))

    def test_overlay_adds_skips_and_private_links_it(self):
        shutil.rmtree(self.overlay)
        shutil.copytree(ROOT / "example", self.overlay)
        data = json.loads((self.overlay / "install.json").read_text())
        self.write_overlay(**{**data, "skip": data["skip"] + SKIP + ["agy-prompt"]})
        del self.env["AGENT_CONFIG_PRIVATE"]
        self.install("--private", str(self.overlay))
        self.assertEqual((self.home / ".config/agent-config").resolve(), self.overlay)
        skill = self.home / ".claude/skills/my-skill"
        self.assertEqual(skill.resolve(), self.overlay / "skills/my-skill")
        self.assertFalse((self.home / ".pi/agent/extensions/rex-status.ts").exists())
        self.assertFalse((self.home / ".gemini/GEMINI.md").exists())
        self.assertIn("## About me", (self.home / ".claude/CLAUDE.md").read_text())
        self.assertEqual(self.run_tool("check").returncode, 0)

    def test_removes_only_its_own_stale_links(self):
        self.install("pi")
        folder = self.home / ".pi/agent/extensions"
        (folder / "old.ts").symlink_to(ROOT / "pi/old.ts")
        (folder / "theirs.ts").symlink_to(self.tmp / "theirs.ts")
        self.assertIn("old.ts", self.install("pi"))
        self.assertFalse((folder / "old.ts").is_symlink())
        self.assertTrue((folder / "theirs.ts").is_symlink())

    def settings(self):
        return json.loads((self.home / ".claude/settings.json").read_text())

    def overlay_skill(self, name):
        (self.overlay / "skills" / name).mkdir(parents=True)
        return f"skills/{name}"

    def test_removes_hooks_that_the_manifest_no_longer_lists(self):
        path = self.home / ".claude/settings.json"
        path.parent.mkdir()
        mine = {"matcher": "Bash", "hooks": [{"type": "command", "command": "mine"}]}
        path.write_text(json.dumps({"hooks": {"PreToolUse": [mine]}}))
        self.install("claude")
        self.write_overlay(
            skip=[*SKIP, "claude-guard", "claude-lint-edit", "claude-statusline"]
        )
        check = self.run_tool("check", "claude")
        self.assertEqual(check.returncode, 1)
        self.assertIn("remove old hooks", check.stderr)
        self.assertIn("lint-edit", check.stderr)
        self.assertEqual(len(self.settings()["hooks"]["PreToolUse"]), 2)
        self.install("claude")
        settings = self.settings()
        self.assertEqual(settings["hooks"]["PreToolUse"], [mine])
        self.assertNotIn("PostToolUse", settings["hooks"])
        self.assertNotIn("statusLine", settings)
        self.assertEqual(len(settings["hooks"]["Stop"]), 1)
        self.assertEqual(self.run_tool("check", "claude").returncode, 0)

    def test_replaces_a_hook_whose_script_or_key_was_renamed(self):
        self.install("claude", "agy")
        # Turn the installed state into one that an older version of the manifest wrote.
        record = self.home / ".local/state/agent-config/installed.json"
        hooks = self.home / ".gemini/config/hooks.json"
        for path in (record, self.home / ".claude/settings.json", hooks):
            text = path.read_text().replace("claude-hook.ts", "old-hook.ts")
            path.write_text(text.replace('"command-guard"', '"old-guard"'))
        self.assertIn("remove old hooks", self.install())
        (guard,) = self.settings()["hooks"]["PreToolUse"]
        self.assertIn("claude-hook.ts", guard["hooks"][0]["command"])
        self.assertEqual(
            set(json.loads(hooks.read_text())), {"command-guard", "persist-check"}
        )

    def test_keeps_hooks_that_it_did_not_write(self):
        self.install("claude")
        path = self.home / ".claude/settings.json"
        settings = self.settings()
        guard = settings["hooks"]["PreToolUse"][0]
        guard["hooks"].append({"type": "command", "command": "mine"})
        by_hand = {
            "hooks": [{"type": "command", "command": f"{ROOT}/persist-check/mine"}]
        }
        settings["hooks"]["Stop"].append(by_hand)
        path.write_text(json.dumps(settings))
        self.write_overlay(skip=[*SKIP, "claude-guard"])
        self.install("claude")
        self.assertEqual(self.settings()["hooks"]["PreToolUse"], [guard])
        self.assertIn(by_hand, self.settings()["hooks"]["Stop"])

    def test_removes_overlay_links_that_the_overlay_no_longer_lists(self):
        skills = [self.overlay_skill("one"), self.overlay_skill("two")]
        self.write_overlay(skills=skills, skip=SKIP)
        self.install("claude", "pi")
        folder = self.home / ".claude/skills"
        by_hand = self.overlay_skill("by-hand")
        (folder / "by-hand").symlink_to(self.overlay / by_hand)
        self.write_overlay(skills=skills[:1], skip=SKIP)
        check = self.run_tool("check", "claude")
        self.assertEqual(check.returncode, 1)
        self.assertIn(f"remove {folder}/two", check.stderr)
        self.install("claude")
        self.assertFalse((folder / "two").is_symlink())
        self.assertTrue((folder / "one").is_symlink())
        self.assertTrue((folder / "by-hand").is_symlink())
        self.assertTrue((self.home / ".agents/skills/two").is_symlink())
        self.install("pi")
        self.assertFalse((self.home / ".agents/skills/two").is_symlink())

    def test_keeps_a_link_that_was_changed_after_the_install(self):
        self.write_overlay(skills=[self.overlay_skill("one")], skip=SKIP)
        self.install("claude")
        link = self.home / ".claude/skills/one"
        link.unlink()
        link.symlink_to(self.tmp)
        self.write_overlay(skip=SKIP)
        self.install("claude")
        self.assertEqual(link.resolve(), self.tmp)

    def test_learns_about_an_install_from_before_the_record(self):
        skill = self.overlay_skill("one")
        self.write_overlay(skills=[skill], skip=SKIP)
        self.install("claude")
        (self.home / ".local/state/agent-config/installed.json").unlink()
        self.assertEqual(self.run_tool("check", "claude").returncode, 0)
        self.assertIn("nothing to do", self.install("claude"))
        self.write_overlay(skip=[*SKIP, "claude-guard"])
        self.install("claude")
        self.assertFalse((self.home / ".claude/skills/one").is_symlink())
        self.assertNotIn("PreToolUse", self.settings()["hooks"])

    def test_a_missing_overlay_removes_nothing(self):
        self.write_overlay(skills=[self.overlay_skill("one")], skip=SKIP)
        self.install("claude")
        self.overlay.rename(self.tmp / "away")
        self.refuse("is not a folder", "claude")


if __name__ == "__main__":
    unittest.main()
