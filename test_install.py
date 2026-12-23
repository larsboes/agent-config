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
        else p.read_bytes()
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

    def deploy_repo(self):
        return self.home / ".local/lib/agent-config/repo"

    def test_dry_run_changes_nothing(self):
        out = self.install("--dry-run")
        self.assertIn("would copy", out)
        self.assertIn("would install shim", out)
        self.assertEqual(files(self.home), {})

    def test_install_then_check_then_install_again(self):
        self.assertEqual(self.run_tool("check").returncode, 1)
        self.install()
        # Deployed repo copy, shims and skills are real files/folders — no symlinks.
        deploy = self.deploy_repo()
        self.assertTrue((deploy / "pi/command-guard.ts").is_file())
        self.assertTrue((deploy / "guard/secret-rules.ts").is_file())
        self.assertFalse(deploy.is_symlink())
        self.assertFalse(any(deploy.rglob("node_modules")))
        self.assertFalse(any(path.is_symlink() for path in self.home.rglob("*")))

        shim = self.home / ".local/bin/council"
        self.assertTrue(shim.is_file() and not shim.is_symlink())
        self.assertIn(str(deploy / "council/council"), shim.read_text())
        self.assertTrue(os.access(shim, os.X_OK))

        for skill_dir in (".claude/skills/wrap-up", ".agents/skills/wrap-up"):
            path = self.home / skill_dir
            self.assertTrue(path.is_dir() and not path.is_symlink())
            self.assertEqual(
                (path / "SKILL.md").read_text(),
                (ROOT / "skills/wrap-up/SKILL.md").read_text(),
            )

        pi_settings = json.loads((self.home / ".pi/agent/settings.json").read_text())
        self.assertIn(str(deploy / "pi/review.ts"), pi_settings["extensions"])
        self.assertIn(str(deploy / "pi/pi-questions"), pi_settings["extensions"])

        settings = json.loads((self.home / ".claude/settings.json").read_text())
        self.assertEqual(
            set(settings["hooks"]),
            {"PreToolUse", "PostToolUse"},
        )
        self.assertIn(str(deploy), settings["statusLine"]["command"])
        self.assertNotIn("{", settings["statusLine"]["command"])
        for prompt in (".claude/CLAUDE.md", ".pi/agent/AGENTS.md", ".gemini/GEMINI.md"):
            self.assertIn("# Global instructions", (self.home / prompt).read_text())

        # Deployed command shim works directly.
        help_run = subprocess.run(
            [str(self.home / ".local/bin/agent-sessions"), "--help"],
            env=self.env,
            capture_output=True,
            text=True,
        )
        self.assertEqual(help_run.returncode, 0, help_run.stderr)

        check = self.run_tool("check", "--json")
        self.assertEqual(check.returncode, 0, check.stdout)
        self.assertTrue(all(row["ok"] for row in json.loads(check.stdout)))
        before = files(self.home)
        self.assertIn("nothing to do", self.install())
        self.assertEqual(files(self.home), before)

    def test_one_agent_leaves_the_others_alone(self):
        self.install("claude")
        skill = self.home / ".claude/skills/council"
        self.assertTrue(skill.is_dir() and not skill.is_symlink())
        self.assertFalse((self.home / ".pi").exists())
        self.assertFalse((self.home / ".gemini").exists())
        self.assertFalse((self.home / ".agents").exists())

    def test_keeps_other_settings_and_saves_a_copy(self):
        path = self.home / ".claude/settings.json"
        path.parent.mkdir()
        mine = {
            "model": "x",
            "hooks": {"PreToolUse": [{"hooks": [{"type": "command", "command": "mine"}]}]},
        }
        path.write_text(json.dumps(mine))
        path.chmod(0o600)
        self.install("claude")
        settings = json.loads(path.read_text())
        self.assertEqual(settings["model"], "x")
        self.assertEqual(settings["hooks"]["PreToolUse"][0], mine["hooks"]["PreToolUse"][0])
        self.assertEqual(len(settings["hooks"]["PreToolUse"]), 2)
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        backup = path.with_name("settings.json.before-agent-config")
        self.assertEqual(json.loads(backup.read_text()), mine)

    def test_keeps_other_pi_extensions_in_settings(self):
        path = self.home / ".pi/agent/settings.json"
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps({"defaultModel": "x", "extensions": ["/mine/ext.ts"]}))
        self.install("pi")
        settings = json.loads(path.read_text())
        self.assertEqual(settings["defaultModel"], "x")
        self.assertEqual(settings["extensions"][0], "/mine/ext.ts")
        self.assertIn(str(self.deploy_repo() / "pi/review.ts"), settings["extensions"])

    def test_refuses_files_and_links_it_did_not_create(self):
        skills = self.home / ".claude/skills"
        (skills / "council").mkdir(parents=True)
        self.refuse("was not installed by this repository", "claude")
        (skills / "council").rmdir()
        (skills / "council").symlink_to(self.tmp)
        self.refuse(f"links to {self.tmp}", "claude")

    def test_refuses_edited_copied_skill_or_shim(self):
        self.install("claude")
        skill_md = self.home / ".claude/skills/council/SKILL.md"
        skill_md.write_text("local edit\n")
        self.refuse("changed since the install", "claude")
        skill_md.write_text((ROOT / "skills/council/SKILL.md").read_text())
        shim = self.home / ".local/bin/council"
        shim.write_text("#!/bin/sh\necho mine\n")
        self.refuse("changed since the install", "claude")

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

    def test_overlay_adds_skips_and_deploys_runtime_config(self):
        shutil.rmtree(self.overlay)
        shutil.copytree(ROOT / "example", self.overlay)
        # Also add an overlay command and extension to verify they deploy as copies.
        ext = self.overlay / "pi/custom.ts"
        ext.parent.mkdir(parents=True)
        ext.write_text("export default function() {}\n")
        cmd = self.overlay / "bin/custom-cmd"
        cmd.parent.mkdir(parents=True)
        cmd.write_text("#!/bin/sh\necho ok\n")
        cmd.chmod(0o755)
        data = json.loads((self.overlay / "install.json").read_text())
        self.write_overlay(
            **{
                **data,
                "commands": ["bin/custom-cmd"],
                "extensions": ["pi/custom.ts"],
                "skip": data["skip"] + SKIP + ["agy-prompt"],
            }
        )
        del self.env["AGENT_CONFIG_PRIVATE"]
        self.install("--private", str(self.overlay))
        deployed = self.home / ".config/agent-config"
        self.assertFalse(deployed.is_symlink())
        self.assertEqual((deployed / "guard.json").read_bytes(), (self.overlay / "guard.json").read_bytes())
        self.assertFalse((deployed / "prompt").exists())
        self.assertFalse((deployed / "install.json").exists())
        (self.overlay / "guard.json").write_text("{}")
        (self.overlay / "watch-video.json").write_text("{}")
        self.assertEqual(self.run_tool("check").returncode, 1)
        self.install()
        self.assertEqual((deployed / "watch-video.json").read_text(), "{}")
        self.assertEqual((deployed / "guard.json").read_text(), "{}")
        skill = self.home / ".claude/skills/my-skill"
        self.assertTrue(skill.is_dir() and not skill.is_symlink())
        self.assertTrue((skill / "SKILL.md").is_file())
        pi_settings = json.loads((self.home / ".pi/agent/settings.json").read_text())
        self.assertNotIn(str(self.deploy_repo() / "pi/rex-status.ts"), pi_settings["extensions"])
        deployed_ext = self.home / ".local/lib/agent-config/overlay/extensions/custom.ts"
        self.assertTrue(deployed_ext.is_file() and not deployed_ext.is_symlink())
        self.assertIn(str(deployed_ext), pi_settings["extensions"])
        self.assertTrue((self.home / ".local/bin/custom-cmd").is_file())
        self.assertFalse((self.home / ".gemini/GEMINI.md").exists())
        self.assertIn("## About me", (self.home / ".claude/CLAUDE.md").read_text())
        self.assertEqual(self.run_tool("check").returncode, 0)

    def test_migrates_overlay_and_reads_prompt_from_saved_source(self):
        del self.env["AGENT_CONFIG_PRIVATE"]
        deployed = self.home / ".config/agent-config"
        deployed.parent.mkdir()
        deployed.symlink_to(self.overlay)
        (self.overlay / "guard.json").write_text("{}")
        (self.overlay / "prompt").mkdir()
        (self.overlay / "prompt/profile.md").write_text("private profile")
        self.install()
        self.assertFalse(deployed.is_symlink())
        self.assertTrue((deployed / "guard.json").is_file())
        self.assertIn("private profile", (self.home / ".pi/agent/AGENTS.md").read_text())
        self.assertEqual(self.run_tool("prompt/prompt", "status").returncode, 0)
        self.assertIn("nothing to do", self.install())
        self.overlay.rename(self.tmp / "away")
        self.refuse("is not a folder")

    def test_checks_references_from_installed_skills_not_the_checkout(self):
        skill = self.overlay_skill("portable")
        self.write_overlay(skills=[skill], skip=SKIP)
        guide = self.overlay / "guide.md"
        guide.write_text("exists only above the source skill")
        doc = self.overlay / skill / "SKILL.md"
        doc.write_text("[Guide](../../guide.md) and `../../helper.ts`")
        self.install()
        check = self.run_tool("check")
        self.assertEqual(check.returncode, 1)
        for folder in (".claude", ".agents"):
            self.assertIn(f"{folder}/skills/portable: missing skill reference ../../guide.md", check.stderr)
        self.assertIn("missing skill reference ../../helper.ts", check.stderr)
        guide.rename(doc.parent / "guide here.md")
        doc.write_text("[Guide](guide%20here.md#usage) and `[example](missing.md)`")
        self.install()
        self.assertEqual(self.run_tool("check").returncode, 0)
        self.assertTrue((self.deploy_repo() / "skills/red-team/challenge.md").is_file())
        for folder in (".claude", ".agents"):
            handoff = self.home / folder / "skills/pi-handoff"
            self.assertTrue(os.access(handoff / "handoff", os.X_OK))
            self.assertTrue((handoff / "review-rules.md").is_file())
            self.assertTrue((handoff / "handoff-rules.md").is_file())

    def test_refuses_link_inside_deployed_skill(self):
        self.install()
        target = self.home / ".agents/skills/council/SKILL.md"
        target.unlink()
        target.symlink_to(ROOT / "skills/council/SKILL.md")
        self.refuse("unexpected symlink")

    def test_migrates_legacy_symlinks_and_removes_only_its_own_stale_links(self):
        # Simulate an older symlink-based install alongside user-owned files/links.
        ext_dir = self.home / ".pi/agent/extensions"
        ext_dir.mkdir(parents=True)
        (ext_dir / "old.ts").symlink_to(ROOT / "pi/old.ts")
        (ext_dir / "theirs.ts").symlink_to(self.tmp / "theirs.ts")
        (ext_dir / "local-ext").mkdir()
        (ext_dir / "local-ext/index.ts").write_text("export default () => {};\n")
        skills = self.home / ".agents/skills"
        skills.mkdir(parents=True)
        (skills / "council").symlink_to(ROOT / "skills/council")

        out = self.install("pi")
        self.assertIn("old.ts", out)
        self.assertFalse((ext_dir / "old.ts").is_symlink())
        self.assertTrue((ext_dir / "theirs.ts").is_symlink())
        self.assertTrue((ext_dir / "local-ext/index.ts").is_file())
        self.assertTrue((skills / "council").is_dir() and not (skills / "council").is_symlink())

    def settings(self):
        return json.loads((self.home / ".claude/settings.json").read_text())

    def overlay_skill(self, name):
        folder = self.overlay / "skills" / name
        folder.mkdir(parents=True)
        (folder / "SKILL.md").write_text(f"# {name}\n")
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
        self.assertIn("remove old entries", check.stderr)
        self.assertIn("lint-edit", check.stderr)
        self.assertEqual(len(self.settings()["hooks"]["PreToolUse"]), 2)
        self.install("claude")
        settings = self.settings()
        self.assertEqual(settings["hooks"]["PreToolUse"], [mine])
        self.assertNotIn("PostToolUse", settings["hooks"])
        self.assertNotIn("statusLine", settings)
        self.assertEqual(self.run_tool("check", "claude").returncode, 0)

    def test_replaces_a_hook_whose_script_or_key_was_renamed(self):
        self.install("claude", "agy")
        record = self.home / ".local/state/agent-config/installed.json"
        hooks = self.home / ".gemini/config/hooks.json"
        for path in (record, self.home / ".claude/settings.json", hooks):
            text = path.read_text().replace("claude-hook.ts", "old-hook.ts")
            path.write_text(text.replace('"command-guard"', '"old-guard"'))
        self.assertIn("remove old entries", self.install())
        (guard,) = self.settings()["hooks"]["PreToolUse"]
        self.assertIn("claude-hook.ts", guard["hooks"][0]["command"])
        self.assertEqual(
            set(json.loads(hooks.read_text())), {"command-guard"}
        )

    def test_merges_permission_rules_and_removes_only_its_own(self):
        path = self.home / ".gemini/antigravity-cli/settings.json"
        mine = ["command(mine)", "command(git log)"]
        path.parent.mkdir(parents=True)
        path.write_text(
            json.dumps({"model": "mine", "permissions": {"allow": mine}})
        )
        self.install("agy")
        settings = json.loads(path.read_text())
        allow = settings["permissions"]["allow"]
        self.assertEqual(settings["model"], "mine")
        self.assertEqual(allow[:2], mine)
        self.assertIn("command(git status)", allow)
        self.assertEqual(len(allow), len(set(allow)))
        self.install("agy")
        self.assertEqual(json.loads(path.read_text()), settings)
        self.write_overlay(skip=[*SKIP, "agy-permissions"])
        self.install("agy")
        self.assertEqual(
            json.loads(path.read_text())["permissions"], {"allow": mine}
        )

    def test_keeps_hooks_that_it_did_not_write(self):
        self.install("claude")
        path = self.home / ".claude/settings.json"
        settings = self.settings()
        guard = settings["hooks"]["PreToolUse"][0]
        guard["hooks"].append({"type": "command", "command": "mine"})
        by_hand = {
            "hooks": [
                {"type": "command", "command": f"{self.deploy_repo()}/lint-edit/mine"}
            ]
        }
        settings["hooks"]["PostToolUse"].append(by_hand)
        path.write_text(json.dumps(settings))
        self.write_overlay(skip=[*SKIP, "claude-guard"])
        self.install("claude")
        self.assertEqual(self.settings()["hooks"]["PreToolUse"], [guard])
        self.assertIn(by_hand, self.settings()["hooks"]["PostToolUse"])

    def test_removes_overlay_copies_and_pi_extensions_when_dropped(self):
        skills = [self.overlay_skill("one"), self.overlay_skill("two")]
        self.write_overlay(skills=skills, skip=SKIP)
        self.install("claude", "pi")
        folder = self.home / ".claude/skills"
        by_hand = folder / "by-hand"
        by_hand.mkdir()
        (by_hand / "SKILL.md").write_text("# mine\n")

        self.write_overlay(skills=skills[:1], skip=[*SKIP, "review.ts"])
        check = self.run_tool("check", "claude")
        self.assertEqual(check.returncode, 1)
        self.assertIn(f"remove {folder}/two", check.stderr)
        self.install("claude")
        self.assertFalse((folder / "two").exists())
        self.assertTrue((folder / "one").is_dir())
        self.assertTrue((by_hand / "SKILL.md").is_file())
        self.assertTrue((self.home / ".agents/skills/two").is_dir())

        self.install("pi")
        self.assertFalse((self.home / ".agents/skills/two").exists())
        pi_settings = json.loads((self.home / ".pi/agent/settings.json").read_text())
        self.assertNotIn(str(self.deploy_repo() / "pi/review.ts"), pi_settings["extensions"])

    def test_keeps_a_copied_skill_that_was_edited_after_the_install(self):
        self.write_overlay(skills=[self.overlay_skill("one")], skip=SKIP)
        self.install("claude")
        skill_md = self.home / ".claude/skills/one/SKILL.md"
        skill_md.write_text("# edited by user\n")
        self.write_overlay(skip=SKIP)
        self.install("claude")
        self.assertEqual(skill_md.read_text(), "# edited by user\n")

    def test_learns_about_an_install_from_before_the_record(self):
        skill = self.overlay_skill("one")
        self.write_overlay(skills=[skill], skip=SKIP)
        self.install("claude")
        (self.home / ".local/state/agent-config/installed.json").unlink()
        self.assertEqual(self.run_tool("check", "claude").returncode, 0)
        self.assertIn("nothing to do", self.install("claude"))
        self.write_overlay(skip=[*SKIP, "claude-guard"])
        self.install("claude")
        self.assertFalse((self.home / ".claude/skills/one").exists())
        self.assertNotIn("PreToolUse", self.settings()["hooks"])

    def test_a_missing_overlay_removes_nothing(self):
        self.write_overlay(skills=[self.overlay_skill("one")], skip=SKIP)
        self.install("claude")
        self.overlay.rename(self.tmp / "away")
        self.refuse("is not a folder", "claude")


if __name__ == "__main__":
    unittest.main()
