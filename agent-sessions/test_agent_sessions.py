"""agent-sessions against fake Pi and Claude Code logs and a throwaway git repository."""

from datetime import datetime, timezone
import importlib.machinery
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
loader = importlib.machinery.SourceFileLoader(
    "agent_sessions", str(HERE / "agent-sessions")
)
spec = importlib.util.spec_from_loader("agent_sessions", loader)
tool = importlib.util.module_from_spec(spec)
loader.exec_module(tool)


class Sessions(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp()).resolve()
        self.repo = self.tmp / "repo"
        self.repo.mkdir()
        subprocess.run(["git", "init", "-q", self.repo], check=True)
        for name in ("a.py", "b.md", "c.txt", "d.txt"):
            (self.repo / name).write_text("x\n")
        logs = {"pi": self.tmp / "pi", "claude": self.tmp / "claude"}
        for folder in logs.values():
            folder.mkdir()
        cwd = str(self.repo)
        pi = [
            {"type": "session", "cwd": cwd},
            {
                "type": "message",
                "message": {
                    "role": "assistant",
                    "content": [
                        {
                            "type": "toolCall",
                            "name": "edit",
                            "arguments": {"path": "a.py"},
                        }
                    ],
                },
            },
        ]
        claude = [
            {"type": "user", "cwd": cwd, "message": {"role": "user", "content": "hi"}},
            {
                "type": "assistant",
                "message": {
                    "role": "assistant",
                    "content": [
                        {
                            "type": "tool_use",
                            "name": "Write",
                            "input": {"file_path": f"{cwd}/b.md"},
                        },
                        {
                            "type": "tool_use",
                            "name": "Bash",
                            "input": {"command": f"sd x y {cwd}/c.txt"},
                        },
                    ],
                },
            },
        ]
        (logs["pi"] / "p.jsonl").write_text("\n".join(map(json.dumps, pi)))
        (logs["claude"] / "c.jsonl").write_text("\n".join(map(json.dumps, claude)))
        tool.LOGS = logs
        tool.CLAUDE_RUNS = self.tmp / "runs"
        tool.CLAUDE_RUNS.mkdir()
        tool.live_processes = lambda: [("claude", cwd, 7)]
        tool.rex_reports = lambda: {}
        tool.repo_root.cache_clear()
        tool.OWN_IDS = {"c"}

    def test_attributes_files_and_marks_live(self):
        [repo] = tool.report(60)
        by_agent = {s["agent"]: s for s in repo["sessions"]}
        self.assertEqual(by_agent["pi"]["files"], ["a.py"])
        self.assertFalse(by_agent["pi"]["live"])
        self.assertEqual(by_agent["claude"]["files"], ["b.md"])
        self.assertEqual(by_agent["claude"]["maybe"], ["c.txt"])
        self.assertTrue(by_agent["claude"]["live"])
        self.assertTrue(by_agent["claude"]["you"])
        self.assertFalse(by_agent["pi"]["you"])
        self.assertEqual(repo["unattributed"], ["d.txt"])
        self.assertEqual(repo["live"], ["claude"])

    def test_path_filter(self):
        self.assertEqual(tool.report(60, str(self.tmp)), [])

    def add(self, agent, *entries):
        [log] = tool.LOGS[agent].glob("*.jsonl")
        with log.open("a") as f:
            f.write("".join("\n" + json.dumps(e) for e in entries))
        [repo] = tool.report(60)
        return next(s for s in repo["sessions"] if s["agent"] == agent), repo

    def says(self, stop, **more):
        content = [{"type": "text", "text": "Done."}]
        message = {"role": "assistant", "content": content, **stop}
        return {"type": "assistant", "message": message, **more}

    def run_says(self, **record):
        """Claude Code's own record of the live process."""
        record = {"sessionId": "c", "startedAt": 1000, **record}
        (tool.CLAUDE_RUNS / "7.json").write_text(json.dumps(record))

    def test_title_turn_and_summary(self):
        away = {
            "type": "system",
            "subtype": "away_summary",
            "content": "Waits for you.",
        }
        session, repo = self.add(
            "claude",
            {"type": "ai-title", "aiTitle": "Fix the map"},
            self.says({"stop_reason": "end_turn"}),
            away,
        )
        self.assertEqual(session["title"], "Fix the map")
        self.assertEqual(session["turn"], "yours")
        self.assertEqual(session["summary"], "Waits for you.")
        shown = tool.markdown([repo], 60)
        self.assertIn("(live, your turn, you, last", shown)
        self.assertIn("Fix the map. Edited b.md", shown)
        self.assertIn("  - Waits for you.", shown)

    def test_a_new_prompt_drops_the_old_summary(self):
        session, _ = self.add(
            "claude",
            self.says({"stop_reason": "end_turn"}),
            {"type": "system", "subtype": "away_summary", "content": "Waits for you."},
            {"type": "user", "message": {"role": "user", "content": "go on"}},
        )
        self.assertIsNone(session["summary"])
        self.assertEqual(session["turn"], "agent")

    def test_a_compaction_while_idle_keeps_the_turn_and_the_summary(self):
        compaction = {
            "type": "user",
            "isCompactSummary": True,
            "message": {"role": "user", "content": "This session is continued."},
        }
        session, _ = self.add(
            "claude",
            self.says({"stop_reason": "end_turn"}),
            {"type": "system", "subtype": "away_summary", "content": "Waits for you."},
            compaction,
        )
        self.assertEqual(session["turn"], "yours")
        self.assertEqual(session["summary"], "Waits for you.")

    def test_a_tool_result_or_a_subagent_does_not_end_the_turn(self):
        result = [{"type": "tool_result", "content": "ok"}]
        session, _ = self.add(
            "claude",
            {"type": "user", "message": {"role": "user", "content": result}},
            self.says({"stop_reason": "end_turn"}, isSidechain=True),
        )
        self.assertEqual(session["turn"], "agent")

    def test_the_record_of_claude_code_decides_before_the_log(self):
        done = self.says({"stop_reason": "end_turn"})
        for status, more, turn, shown in (
            ("busy", {}, "agent", "(live, working, you"),
            (
                "waiting",
                {"waitingFor": "permission prompt"},
                "yours",
                "(live, your turn, waits for: permission prompt, you",
            ),
            ("shell", {}, "yours", "(live, your turn, a command still runs, you"),
            ("idle", {}, "yours", "(live, your turn, you"),
        ):
            with self.subTest(status):
                self.run_says(status=status, **more)
                session, repo = self.add("claude", done)
                self.assertEqual(session["turn"], turn)
                self.assertIn(shown, tool.markdown([repo], 60))

    def test_a_record_names_the_live_session_however_old_its_log_is(self):
        self.run_says(status="idle")
        os.utime(tool.LOGS["claude"] / "c.jsonl", (0, 0))
        newer = tool.LOGS["claude"] / "n.jsonl"
        newer.write_text(
            json.dumps(
                {
                    "type": "user",
                    "cwd": str(self.repo),
                    "message": {"role": "user", "content": "other"},
                }
            )
        )
        [repo] = tool.report(60)
        live = {s["id"]: s["live"] for s in repo["sessions"] if s["agent"] == "claude"}
        self.assertEqual(live, {"c": True, "n": False})

    def test_a_background_agent_still_works_for_the_session(self):
        def result(text):
            content = [{"type": "tool_result", "content": text}]
            message = {"role": "user", "content": content}
            at = "2026-01-02T00:00:00Z"
            return {"type": "user", "timestamp": at, "message": message}

        self.run_says(status="idle")
        done = self.says({"stop_reason": "end_turn"})
        quoted = result("The log says: Workflow launched in background. Task ID: q1")
        session, _ = self.add("claude", quoted, done)
        self.assertEqual(session["turn"], "yours")
        flow = result("Workflow launched in background. Task ID: w1\nSummary: x")
        agent = result(
            [
                {
                    "type": "text",
                    "text": "Async agent launched successfully.\nagentId: a1 (x)",
                }
            ]
        )
        session, _ = self.add("claude", flow, agent, done)
        self.assertEqual(session["turn"], "agent")
        ends = [
            {"type": "queue-operation", "content": f"<task-id>{i}</task-id>"}
            for i in ("w1", "a1")
        ]
        session, _ = self.add("claude", ends[0])
        self.assertEqual(session["turn"], "agent")
        session, _ = self.add("claude", ends[1])
        self.assertEqual(session["turn"], "yours")

    def test_a_background_agent_ends_with_its_process(self):
        flow = {
            "type": "tool_result",
            "content": "Workflow launched in background. Task ID: w1",
        }
        message = {"role": "user", "content": [flow]}
        started = {
            "type": "user",
            "timestamp": "2026-01-02T00:00:00Z",
            "message": message,
        }
        after = datetime(2026, 1, 3, tzinfo=timezone.utc).timestamp() * 1000
        self.run_says(status="idle", startedAt=after)
        session, _ = self.add("claude", started, self.says({"stop_reason": "end_turn"}))
        self.assertEqual(session["turn"], "yours")

    def test_an_interrupted_or_failed_run_is_your_turn(self):
        text = [{"type": "text", "text": "[Request interrupted by user]"}]
        session, _ = self.add(
            "claude", {"type": "user", "message": {"role": "user", "content": text}}
        )
        self.assertEqual(session["turn"], "yours")
        for reason in ("aborted", "error"):
            session, _ = self.add("pi", self.says({"stopReason": reason}))
            self.assertEqual(session["turn"], "yours")

    def test_the_time_is_that_of_the_last_message(self):
        at = "2026-01-02T03:04:05.678Z"
        session, _ = self.add(
            "claude",
            self.says({"stop_reason": "end_turn"}, timestamp=at),
            {"type": "system", "subtype": "x", "timestamp": "2026-02-02T03:04:05Z"},
        )
        self.assertEqual(session["last_at"], "2026-01-02T03:04:05+00:00")

    def test_a_changed_link_that_leaves_the_repository(self):
        (self.tmp / "data").mkdir()
        (self.repo / "data").symlink_to(self.tmp / "data")
        [repo] = tool.report(60)
        self.assertIn("data", repo["unattributed"])

    def test_works_in_names_the_repository_that_a_session_edits(self):
        other = self.tmp / "other"
        subprocess.run(["git", "init", "-q", other], check=True)
        edits = [
            {"type": "tool_use", "name": "Edit", "input": {"file_path": f"{other}/{n}"}}
            for n in ("new/x.ts", "y.ts")
        ]
        message = {"role": "assistant", "content": edits}
        session, repo = self.add("claude", {"type": "assistant", "message": message})
        self.assertEqual(session["works_in"], str(other))
        self.assertIn(f"  - works in {other}", tool.markdown([repo], 60))

    def test_an_agent_without_a_readable_log_and_a_folder_without_git(self):
        folder = self.tmp / "plain"
        folder.mkdir()
        at = "2026-01-02T03:04:05.123456789+01:00"
        tool.live_processes = lambda: [
            ("agy", str(folder), 8),
            ("agy", str(folder), 9),
        ]
        tool.rex_reports = lambda: {
            8: {"state": "blocked", "title": "Draw a map", "updated_at": at}
        }
        plain = next(r for r in tool.report(60) if r["repo"] == str(folder))
        agy = next(s for s in plain["sessions"] if s["title"])
        silent = next(s for s in plain["sessions"] if not s["title"])
        self.assertEqual((agy["title"], agy["turn"]), ("Draw a map", "yours"))
        self.assertEqual(agy["last_at"], "2026-01-02T03:04:05+01:00")
        self.assertEqual((silent["title"], silent["turn"]), (None, None))
        shown = tool.markdown([plain], 60)
        self.assertIn("- agy (live, your turn, last ", shown)
        self.assertIn("- agy (live): Its edits are not known", shown)

    def test_without_a_title_the_first_prompt_stands_in(self):
        session, _ = self.add("claude")
        self.assertEqual(session["title"], "hi")

    def test_pi_name_and_turn(self):
        session, _ = self.add(
            "pi",
            {"type": "session_info", "name": "handoff-map"},
            self.says({"stopReason": "stop"}),
        )
        self.assertEqual((session["title"], session["turn"]), ("handoff-map", "yours"))


if __name__ == "__main__":
    unittest.main()
