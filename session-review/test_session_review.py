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

    def test_separates_results_mentions_commands_and_batched_reads(self):
        path = "/home/me/.agents/skills/wrap-up/SKILL.md"

        def call(name, ident):
            entry = pi_read(path)
            entry["message"]["content"][0].update(name=name, id=ident)
            return entry

        def result(ident, **fields):
            return {"message": {"role": "toolResult", "toolCallId": ident, **fields}}

        nested = [
            {"name": "read", "arguments": {"path": path}, "status": "ok"},
            {"name": "read", "arguments": {"path": path}, "status": "unfinished"},
            {"name": "read", "status": "ok"},
        ]
        entries = [
            call("read", "one"),
            call("read", "two"),
            result("two", isError=True),
            result("one", isError=False),
            call("edit", "three"),
            call("grep", "four"),
            call("codemode", "five"),
            result("five", nestedCalls={"calls": nested, "complete": False}),
            pi_user("/skill:wrap-up now"),
            pi_user("mention /wrap-up here"),
            pi_read(path),
            pi_read(path + ".bak"),
        ]
        with tempfile.TemporaryDirectory() as d:
            files = [("pi", self.write(d, "pi.jsonl", entries))]
            report = sr.review(files, ["wrap-up"], 3)
        self.assertEqual(report["skills"], {"wrap-up": 5})
        self.assertEqual(
            report["skill_events"]["wrap-up"],
            {
                "reads": 2,
                "failed": 1,
                "unconfirmed": 2,
                "mentions": 2,
                "commands": 1,
            },
        )
        self.assertEqual(report["incomplete_batches"], 1)
        self.assertNotIn("Never loaded", sr.markdown(report, 14))

    def test_claude_results_are_scoped_to_the_session(self):
        skill = claude_skill("plugin:wrap-up")
        skill["message"]["content"][0]["id"] = "one"
        read = {
            "message": {
                "role": "assistant",
                "content": [
                    {
                        "type": "tool_use",
                        "name": "Read",
                        "id": "two",
                        "input": {"file_path": "/x/skills/wrap-up/SKILL.md"},
                    }
                ],
            }
        }
        results = {
            "message": {
                "role": "user",
                "content": [
                    {"type": "tool_result", "tool_use_id": "one"},
                    {"type": "tool_result", "tool_use_id": "two", "is_error": False},
                ],
            }
        }
        with tempfile.TemporaryDirectory() as d:
            files = [
                ("claude", self.write(d, "a.jsonl", [skill, read, results, skill])),
                ("claude", self.write(d, "b.jsonl", [results])),
            ]
            report = sr.review(files, ["wrap-up"], 3)
        self.assertEqual(
            report["skill_events"]["wrap-up"],
            {
                "invocations": 1,
                "reads": 1,
                "unconfirmed": 1,
            },
        )

    def test_phrases_ignore_paths_code_and_pastes(self):
        text = "see /var/folders/ab/cd/x.png and `git push --force` <pasted_content id=1>big paste here</pasted_content>"
        self.assertEqual(sr.phrases(text), set())


if __name__ == "__main__":
    unittest.main()
