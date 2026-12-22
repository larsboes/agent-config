"""./verify must not pass without testing. These runs select parts that do not exist."""

from pathlib import Path
import re
import subprocess
import unittest

ROOT = Path(__file__).resolve().parent


def verify(*parts):
    return subprocess.run([ROOT / "verify", *parts], capture_output=True, text=True)


class Verify(unittest.TestCase):
    def test_an_unknown_part_fails(self):
        result = verify("nosuchpart")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("nosuchpart", result.stderr)

    def test_list_names_every_test_file_and_python_tool(self):
        listed = verify("--list")
        self.assertEqual(listed.returncode, 0, listed.stderr)
        lines = dict.fromkeys(("bun", "lint", "python"), "")
        for line in listed.stdout.splitlines():
            name, _, command = line.partition(": ")
            lines[name] = lines.get(name, "") + f" {command} "
        for test in ROOT.glob("pi/*.test.ts"):
            self.assertIn(f" ./pi/{test.name} ", lines["bun"])
        self.assertNotIn("pi-web-access", lines["bun"])
        for test in [*ROOT.glob("test_*.py"), *ROOT.glob("*/test_*.py")]:
            if test.parent.name != "contain":
                self.assertIn(f" {test.relative_to(ROOT)} ", lines["python"])
        for tool in [ROOT / "install", *ROOT.glob("*/*")]:
            if tool.is_file() and not tool.suffix:
                with tool.open("rb") as f:
                    if re.match(rb"#!.*python", f.readline()):
                        self.assertIn(f" {tool.relative_to(ROOT)} ", lines["lint"])


if __name__ == "__main__":
    unittest.main()
