// bot-text.json against the Worker and scripts: every text("group.name", {…})
// call names an existing key and supplies exactly its placeholders, and every
// key is used by the Worker, the scripts or build.py.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { text } from "../src/messages.js";
import { createText } from "../src/text.js";
import { table } from "../scripts/bot-text.mjs";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const SOURCES = [
  ...readdirSync(here("../src")).map((f) => `../src/${f}`),
  ...readdirSync(here("../scripts")).filter((f) => f.endsWith(".mjs")).map((f) => `../scripts/${f}`),
].filter((f) => !f.endsWith("text.js") && !f.endsWith("messages.js") && !f.endsWith("bot-text.mjs"));

const placeholders = (template) =>
  new Set([...template.replace(/\{\{|\}\}/g, "").matchAll(/\{(\w+)\}/g)].map((m) => m[1]));

// Call arguments must be flat: `text("a.b", { x, y: expr })`.
function calls() {
  const found = [];
  for (const file of SOURCES) {
    const src = readFileSync(here(file), "utf8");
    for (const m of src.matchAll(/\btext\(\s*"(\w+\.\w+)"\s*(?:,\s*\{([^}]*)\})?/g)) {
      const names = (m[2] || "").split(",").map((s) => s.trim().split(/[:\s]/)[0]).filter(Boolean);
      found.push({ file, key: m[1], names: new Set(names) });
    }
  }
  return found;
}

test("every text() call names a key and supplies exactly its placeholders", () => {
  const found = calls();
  assert.ok(found.length > 10);
  for (const { file, key, names } of found) {
    const [group, name] = key.split(".");
    assert.equal(typeof table[group]?.[name], "string", `${file}: ${key}`);
    assert.deepEqual([...names].sort(), [...placeholders(table[group][name])].sort(), `${file}: ${key}`);
  }
});

test("every key of bot-text.json is used by the Worker, a script or build.py", () => {
  const used = new Set(calls().map((c) => c.key));
  const py = readFileSync(here("../../build.py"), "utf8");
  for (const m of py.matchAll(/bot_text\(\s*"(\w+\.\w+)"/g)) used.add(m[1]);
  for (const [group, entries] of Object.entries(table))
    for (const name of Object.keys(entries))
      assert.ok(used.has(`${group}.${name}`), `${group}.${name} is unused`);
});

test("the Worker's bundled table is bot-text.json", () => {
  const disk = JSON.parse(readFileSync(here("../../bot-text.json"), "utf8"));
  assert.deepEqual(table, disk);
  assert.equal(text("replies.signed_out"), disk.replies.signed_out);
});

test("text(): fills placeholders, keeps literal braces, throws on a missing key or value", () => {
  const t = createText({ g: { a: "x {one} {{y}} {two}" } });
  assert.equal(t("g.a", { one: 1, two: "b" }), "x 1 {y} b");
  assert.throws(() => t("g.a", { one: 1 }), /two/);
  assert.throws(() => t("g.nope"), /no "g.nope"/);
});
