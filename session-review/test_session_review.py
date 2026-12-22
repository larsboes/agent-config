"""session-review against small Pi and Claude Code logs written to a temporary folder."""

import importlib.machinery
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
loader = importlib.machinery.SourceFileLoader(
    "session_review", str(HERE / "session-review")
)
spec = importlib.util.spec_from_loader("session_review", loader)
sr = importlib.util.module_from_spec(spec)
loader.exec_module(sr)


def pi_user(text):
    return {
        "type": "message",
        "message": {"role": "user", "content": [{"type": "text", "text": text}]},
    }


def pi_read(path):
    return {
        "type": "message",
        "message": {
            "role": "assistant",
            "content": [
                {"type": "toolCall", "name": "read", "arguments": {"path": path}}
            ],
        },
    }


def claude_user(text, meta=False):
    return {
        "type": "user",
        "isMeta": meta,
        "message": {"role": "user", "content": text},
    }


def claude_skill(name):
    return {
        "type": "assistant",
        "message": {
            "role": "assistant",
            "content": [
                {"type": "tool_use", "name": "Skill", "input": {"skill": name}}
            ],
        },
    }


class SessionReview(unittest.TestCase):
    def write(self, folder, name, entries):
        path = Path(folder) / name
        path.write_text("\n".join(json.dumps(e) for e in entries) + "\n")
        return path

    def test_counts_skills_corrections_and_repeats(self):
        with tempfile.TemporaryDirectory() as d:
            files = []
            for i in range(3):
                files.append(
                    (
                        "pi",
                        self.write(
                            d,
                            f"p{i}.jsonl",
                            [
                                pi_user("please continue as you recommend now"),
                                pi_read("/Users/x/.agents/skills/wrap-up/SKILL.md"),
                            ],
                        ),
                    )
                )
            files.append(
                (
                    "claude",
                    self.write(
                        d,
                        "c.jsonl",
                        [
                            claude_user("no, why are you editing the router config"),
                            claude_user("<command-name>/model</command-name>"),
                            claude_user("continue as you recommend", meta=True),
                            claude_skill("plugin:wrap-up"),
                        ],
                    ),
                )
            )
            result = sr.review(files, ["wrap-up", "unused"], min_sessions=3)
        self.assertEqual(result["sessions"], 4)
        self.assertEqual(result["skills"], {"wrap-up": 4, "unused": 0})
        self.assertEqual(
            [c["text"] for c in result["corrections"]],
            ["no, why are you editing the router config"],
        )
        self.assertIn(("continue as you recommend", 3), result["repeats"])
        self.assertEqual(result["messages"], 4)

    def test_phrases_ignore_paths_code_and_pastes(self):
        text = "see /var/folders/ab/cd/x.png and `git push --force` <pasted_content id=1>big paste here</pasted_content>"
        self.assertEqual(sr.phrases(text), set())


if __name__ == "__main__":
    unittest.main()
