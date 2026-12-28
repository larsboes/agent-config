"""agent-sessions against fake Pi and Claude Code logs and a throwaway git repository."""

import importlib.machinery
import importlib.util
import json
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
        tool.live_processes = lambda: [("claude", cwd)]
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
