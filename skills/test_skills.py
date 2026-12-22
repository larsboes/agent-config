"""Lint every skill against the Agent Skills format that all three agents load.

Checks: `name` equals the folder name, `description` exists and fits the 1024-character limit,
and every relative Markdown link in SKILL.md points to a file that exists.
"""

from pathlib import Path
import re
import unittest

SKILLS = Path(__file__).resolve().parent
DESCRIPTION_LIMIT = 1024
LINK = re.compile(r"\]\(([^)#\s]+)(?:#[^)]*)?\)")


def frontmatter(text):
    """Return the `name` and `description` values. A `>-` block joins its indented lines."""
    match = re.match(r"---\n(.*?)\n---\n", text, re.S)
    if not match:
        return {}
    fields, key = {}, None
    for line in match[1].splitlines():
        top = re.match(r"(\w[\w-]*):\s*(.*)", line)
        if top:
            key, value = top[1], top[2].strip()
            fields[key] = "" if value in (">-", ">", "|", "|-") else value.strip("\"'")
        elif key and line.startswith(" "):
            fields[key] = f"{fields[key]} {line.strip()}".strip()
    return fields


class SkillFormat(unittest.TestCase):
    def test_skills(self):
        folders = sorted(p.parent for p in SKILLS.glob("*/SKILL.md"))
        self.assertTrue(folders)
        for folder in folders:
            with self.subTest(skill=folder.name):
                text = (folder / "SKILL.md").read_text()
                fields = frontmatter(text)
                self.assertEqual(fields.get("name"), folder.name)
                description = fields.get("description", "")
                self.assertTrue(description, "description is missing")
                self.assertLessEqual(len(description), DESCRIPTION_LIMIT)
                for target in LINK.findall(text):
                    if "://" in target or target.startswith("mailto:"):
                        continue
                    self.assertTrue((folder / target).exists(), f"dead link: {target}")


if __name__ == "__main__":
    unittest.main()
