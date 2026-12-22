"""council with fake members: no model is called."""

import importlib.machinery
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
loader = importlib.machinery.SourceFileLoader("council_tool", str(HERE / "council"))
spec = importlib.util.spec_from_loader("council_tool", loader)
council = importlib.util.module_from_spec(spec)
loader.exec_module(council)

# A fake member prints a fixed choice; in later rounds it agrees with everyone.
FAKE = """import sys
prompt = sys.argv[-1]
choice = sys.argv[1]
if "STANCE" in prompt:
    letters = [l.split()[1].rstrip(":") for l in prompt.splitlines() if l.startswith("STANCE ")]
    print("I hold.\\n" + "\\n".join(f"STANCE {l}: AGREE" for l in letters))
answer = f"POSITION: go with {choice}\\nCHOICE: {choice}"
print(f"{answer}\\nharness text after the answer\\n{answer}")
"""


def args(**kw):
    base = dict(
        question="Pick one",
        option=["x", "y"],
        context=[],
        members="m1,m2,m3",
        quick=False,
        max_rounds=3,
        out=None,
    )
    base.update(kw)
    return SimpleNamespace(**base)


class Council(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        script = self.dir / "fake.py"
        script.write_text(FAKE)
        council.MEMBERS = {
            "m1": [sys.executable, str(script), "x"],
            "m2": [sys.executable, str(script), "x"],
            "m3": [sys.executable, str(script), "y"],
            "broken": [sys.executable, "-c", "import sys; sys.exit(3)"],
        }

    def result(self):
        return json.loads((self.dir / "out/council.json").read_text())

    def test_split_runs_all_rounds_and_maps_the_split(self):
        self.assertEqual(council.run(args(out=str(self.dir / "out"))), 0)
        result = self.result()
        self.assertEqual(len(result["rounds"]), 3)
        self.assertEqual(result["map"], {"A-B": True, "A-C": False, "B-C": False})
        first = result["rounds"][0]["A"]["text"]
        self.assertNotIn("harness text", first)
        self.assertEqual(first.count("POSITION:"), 1)

    def test_consensus_stops_after_the_first_cross_examination(self):
        self.assertEqual(
            council.run(args(option=[], members="m1,m2", out=str(self.dir / "out"))), 0
        )
        result = self.result()
        self.assertEqual(len(result["rounds"]), 2)
        self.assertEqual(result["map"], {"A-B": True})

    def test_missing_member_is_named_and_two_are_required(self):
        self.assertEqual(
            council.run(args(members="m1,broken", out=str(self.dir / "out"))), 2
        )
        self.assertIn("broken", self.result()["missing"])

    def test_refuses_credentials(self):
        with self.assertRaises(SystemExit):
            council.run(args(question="key ghp_" + "a" * 36))

    def test_check_requires_sections_and_honest_split(self):
        council.run(args(out=str(self.dir / "out")))
        verdict = self.dir / "verdict.md"
        verdict.write_text("## Recommendation\nx\n")
        self.assertEqual(
            council.check(
                SimpleNamespace(
                    council=str(self.dir / "out/council.json"), verdict=str(verdict)
                )
            ),
            1,
        )
        sections = "\n".join(f"## {s}\nText." for s in council.VERDICT_SECTIONS)
        verdict.write_text(sections.replace("## Split\nText.", "## Split\nNone."))
        self.assertEqual(
            council.check(
                SimpleNamespace(
                    council=str(self.dir / "out/council.json"), verdict=str(verdict)
                )
            ),
            1,
        )
        verdict.write_text(
            sections.replace("## Split\nText.", "## Split\nC against A-C and B-C.")
        )
        self.assertEqual(
            council.check(
                SimpleNamespace(
                    council=str(self.dir / "out/council.json"), verdict=str(verdict)
                )
            ),
            0,
        )


if __name__ == "__main__":
    unittest.main()
