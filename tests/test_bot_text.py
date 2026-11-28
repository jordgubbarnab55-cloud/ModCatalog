"""bot-text.json against build.py: every `bot_text("key", name=...)` call
names an existing key and supplies exactly the placeholders of its string."""

import ast
import json
import pathlib
import re
import unittest

import build

ROOT = pathlib.Path(__file__).resolve().parent.parent
TABLE = json.loads((ROOT / "bot-text.json").read_text(encoding="utf-8"))
PLACEHOLDER = re.compile(r"\{\{|\}\}|\{(\w+)\}")


def placeholders(template: str) -> set:
    return {m.group(1) for m in PLACEHOLDER.finditer(template) if m.group(1)}


def build_calls() -> list:
    """(key, keyword names) of every bot_text call in build.py."""
    tree = ast.parse((ROOT / "build.py").read_text(encoding="utf-8"))
    calls = []
    for node in ast.walk(tree):
        if (isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
                and node.func.id == "bot_text"):
            assert isinstance(node.args[0], ast.Constant), "bot_text keys must be literals"
            calls.append((node.args[0].value, {k.arg for k in node.keywords}))
    return calls


class BotTextTests(unittest.TestCase):
    def test_every_call_names_a_key_and_supplies_its_placeholders(self):
        calls = build_calls()
        self.assertTrue(calls)
        for key, supplied in calls:
            group, name = key.split(".")
            self.assertIn(name, TABLE.get(group, {}), key)
            self.assertEqual(placeholders(TABLE[group][name]), supplied, key)

    def test_python_groups_have_no_unused_keys(self):
        used = {key for key, _ in build_calls()}
        for group in ("forum", "rejections"):
            for name in TABLE[group]:
                self.assertIn(f"{group}.{name}", used)

    def test_every_string_is_one_string(self):
        for group, entries in TABLE.items():
            for name, value in entries.items():
                self.assertIsInstance(value, str, f"{group}.{name}")

    def test_formatter(self):
        self.assertEqual(build.bot_text("rejections.unchanged", asset="a.zip"),
                         "already uploaded as a.zip, nothing changed")
        self.assertEqual(build.bot_text("rejections.metadata_image_shape"),
                         'metadata: "image" must be null or {"mime", "data"}')
        with self.assertRaises(KeyError):
            build.bot_text("rejections.unchanged")
        with self.assertRaises(KeyError):
            build.bot_text("rejections.nope")


if __name__ == "__main__":
    unittest.main()
