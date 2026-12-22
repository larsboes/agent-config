"""Run: python3 -m unittest persist-check/test_persist_check.py"""

import importlib.machinery
import importlib.util
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

os.environ["PERSIST_CHECK_STATE_DIR"] = tempfile.mkdtemp()
_path = str(Path(__file__).resolve().parent / "persist-check")
_loader = importlib.machinery.SourceFileLoader("persist_check", _path)
_spec = importlib.util.spec_from_loader("persist_check", _loader)
pc = importlib.util.module_from_spec(_spec)
_loader.exec_module(pc)

CTX = pc.CONFIG["context_percent"]
QUOTA = pc.CONFIG["quota_percent"]


def status(session, ctx, five_hour=None, resets=1000):
    data = {"session_id": session, "context_window": {"used_percentage": ctx}}
    if five_hour is not None:
        data["rate_limits"] = {
            "five_hour": {"used_percentage": five_hour, "resets_at": resets}
        }
    return data


class Save(unittest.TestCase):
    def test_concurrent_writers_to_one_session_do_not_fail(self):
        from concurrent.futures import ThreadPoolExecutor

        path = pc.state_file("claude", "concurrent")
        with ThreadPoolExecutor(8) as pool:
            list(pool.map(lambda i: pc.save(path, {"n": i}), range(200)))
        self.assertIn("n", pc.load(path))
        self.assertEqual(list(path.parent.glob(".claude-concurrent.*.tmp")), [])


class Due(unittest.TestCase):
    def test_asks_once_then_rearms_below_threshold(self):
        state = {}
        reading = {"key": "context", "label": "context", "kind": "context"}
        self.assertEqual(pc.due(state, [{**reading, "percent": CTX - 1}]), [])
        self.assertEqual(
            pc.due(state, [{**reading, "percent": CTX}]), [f"context at {CTX}%"]
        )
        self.assertEqual(pc.due(state, [{**reading, "percent": CTX + 5}]), [])
        pc.due(state, [{**reading, "percent": 10}])
        self.assertEqual(len(pc.due(state, [{**reading, "percent": CTX + 1}])), 1)

    def test_unknown_percent_is_ignored(self):
        self.assertEqual(
            pc.due(
                {}, [{"key": "c", "label": "c", "kind": "context", "percent": None}]
            ),
            [],
        )


class Claude(unittest.TestCase):
    def test_statusline_then_stop_blocks_once(self):
        line = pc.claude_statusline(status("s1", CTX + 2, QUOTA + 1))
        self.assertIn(f"ctx {CTX + 2}%", line)
        first = pc.claude_stop({"session_id": "s1"})
        self.assertEqual(first["decision"], "block")
        self.assertIn("context", first["reason"])
        self.assertIn("5-hour quota", first["reason"])
        self.assertIsNone(pc.claude_stop({"session_id": "s1"}))

    def test_new_quota_window_asks_again(self):
        pc.claude_statusline(status("s2", 5, QUOTA, resets=1))
        self.assertIsNotNone(pc.claude_stop({"session_id": "s2"}))
        pc.claude_statusline(status("s2", 5, QUOTA, resets=2))
        self.assertIsNotNone(pc.claude_stop({"session_id": "s2"}))

    def test_stop_hook_active_never_blocks(self):
        pc.claude_statusline(status("s3", 99))
        self.assertIsNone(
            pc.claude_stop({"session_id": "s3", "stop_hook_active": True})
        )


class Agy(unittest.TestCase):
    ROWS = [
        ["Gemini Models", "Weekly Limit Remaining", "83%", "2026-12-20T23:21:56Z"],
        ["Gemini Models", "Five Hour Limit Remaining", "10%", "2026-12-14T12:35:29Z"],
        [
            "Claude and GPT models",
            "Weekly Limit Remaining",
            "50%",
            "2026-12-18T17:10:00Z",
        ],
        ["Claude and GPT models", "Five Hour Limit Remaining", "100%", ""],
    ]

    def test_readings_follow_model_group(self):
        gemini = pc.agy_readings("Gemini 4 Neon (Medium)", self.ROWS)
        self.assertEqual([r["percent"] for r in gemini], [17, 90])
        claude = pc.agy_readings("Claude Opus 5.5", self.ROWS)
        self.assertEqual([r["percent"] for r in claude], [50, 0])
        self.assertEqual(len(pc.agy_readings("auto", self.ROWS)), 4)

    def test_stop_skips_continuations(self):
        self.assertIsNone(
            pc.agy_stop(
                {"continuationActive": True, "terminationReason": "NO_TOOL_CALL"}
            )
        )
        self.assertIsNone(pc.agy_stop({"terminationReason": "USER_CANCELED"}))


def git_repo():
    root = Path(tempfile.mkdtemp())
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    (root / "docs").mkdir()
    (root / "docs/Plan.md").write_text("plan\n")
    (root / "app.py").write_text("v1\n")
    subprocess.run(["git", "-C", str(root), "add", "."], check=True)
    subprocess.run(
        [
            "git",
            "-C",
            str(root),
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "commit",
            "-qm",
            "init",
        ],
        check=True,
    )
    return root


class Docs(unittest.TestCase):
    def test_code_change_without_docs_asks_once_and_docs_rearm(self):
        root, state = git_repo(), {}
        self.assertIsNone(pc.docs_due(state, root))  # baseline
        self.assertIsNone(pc.docs_due(state, root))
        (root / "app.py").write_text("v2\n")
        text = pc.docs_due(state, root)
        self.assertIn("app.py", text)
        self.assertIn(root.name, text)
        (root / "new.py").write_text("x\n")
        self.assertIsNone(pc.docs_due(state, root))  # once until a doc changes
        (root / "docs/Plan.md").write_text("plan v2\n")
        self.assertIsNone(pc.docs_due(state, root))
        (root / "app.py").write_text("v3\n")
        self.assertIsNotNone(pc.docs_due(state, root))

    def test_change_already_dirty_at_baseline_counts_only_when_touched_again(self):
        root, state = git_repo(), {}
        (root / "app.py").write_text("dirty before session\n")
        pc.docs_due(state, root)
        self.assertIsNone(pc.docs_due(state, root))

    def test_commit_with_docs_counts_as_docs(self):
        root, state = git_repo(), {}
        pc.docs_due(state, root)
        (root / "app.py").write_text("v2\n")
        (root / "docs/Plan.md").write_text("plan v2\n")
        subprocess.run(
            [
                "git",
                "-C",
                str(root),
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "commit",
                "-qam",
                "work",
            ],
            check=True,
        )
        self.assertIsNone(pc.docs_due(state, root))

    def test_repo_without_docs_folder_is_skipped(self):
        root = git_repo()
        subprocess.run(["git", "-C", str(root), "rm", "-rq", "docs"], check=True)
        self.assertIsNone(pc.repo_snapshot(root))
        self.assertIsNone(pc.repo_snapshot(tempfile.mkdtemp()))

    def test_claude_stop_combines_both_messages(self):
        root = git_repo()
        pc.claude_start({"session_id": "d1", "cwd": str(root)})
        pc.claude_statusline(status("d1", CTX + 1))
        (root / "app.py").write_text("v2\n")
        reason = pc.claude_stop({"session_id": "d1", "cwd": str(root)})["reason"]
        self.assertIn("Persist check", reason)
        self.assertIn("Docs check", reason)


class Start(unittest.TestCase):
    def note(self, root, name, front):
        path = root / "docs" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("---\n" + front + "\n---\n\n# Note\n")

    def test_lists_open_notes_by_priority_and_records_baseline(self):
        root = git_repo()
        self.note(root, "Workstreams/B.md", 'status: active\npriority: 2\nnext: "do b"')
        self.note(root, "Workstreams/A.md", "status: active\npriority: 1\nnext: do a")
        self.note(root, "Old.md", "status: done\nnext: finished")
        self.note(root, "Idea.md", "status: active")
        text = pc.claude_start({"session_id": "st1", "cwd": str(root)})[
            "hookSpecificOutput"
        ]["additionalContext"]
        self.assertLess(
            text.index("docs/Workstreams/A.md (active): next: do a"), text.index("do b")
        )
        self.assertNotIn("finished", text)
        self.assertNotIn("Idea.md", text)
        (root / "app.py").write_text("v2\n")
        self.assertIn(
            "Docs check",
            pc.claude_stop({"session_id": "st1", "cwd": str(root)})["reason"],
        )

    def test_no_docs_folder_gives_nothing(self):
        self.assertIsNone(
            pc.claude_start({"session_id": "st2", "cwd": tempfile.mkdtemp()})
        )

    def test_agy_start_injects_a_system_message(self):
        root = git_repo()
        self.note(root, "W.md", "status: active\nnext: go")
        out = pc.agy_start({"conversationId": "c1", "workspacePaths": [str(root)]})
        self.assertIn(
            "next: go", out["injectSteps"][0]["systemMessage"]["systemMessage"]
        )


if __name__ == "__main__":
    unittest.main()
