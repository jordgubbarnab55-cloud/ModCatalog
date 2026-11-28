// site/text.js is the one home of the page's wording: every key the HTML and
// the scripts use exists there, with the placeholders the code fills, and
// index.html carries no hard-coded text of its own.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { TEXT } from "../../site/text.js";
import { fmt, raw, t, plural, applyText } from "../../site/text-lib.js";
import { statusMessage, redeemCode, checkToken } from "../../site/upload-lib.js";

const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "site");
const html = readFileSync(path.join(SITE, "index.html"), "utf8");
const scripts = readdirSync(SITE)
  .filter((f) => f.endsWith(".js") && f !== "text.js" && f !== "text-lib.js")
  .map((f) => ({ file: f, source: readFileSync(path.join(SITE, f), "utf8") }));
// index.html's own module script counts as a script of the page
const htmlScript = (html.match(/<script type="module">([\s\S]*?)<\/script>/) ?? [])[1] ?? "";
const sources = [...scripts, { file: "index.html", source: htmlScript }];

/** Every leaf of TEXT as [dotted key, string]. */
function leaves(node = TEXT, prefix = "") {
  return Object.entries(node).flatMap(([k, v]) => {
    const key = prefix + k;
    return typeof v === "string" ? [[key, v]] : leaves(v, key + ".");
  });
}
const LEAVES = new Map(leaves());
const GROUPS = new Set(Object.keys(TEXT));
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);

/** The keys a string literal could stand for: itself, or both variants of a plural base. */
function keysOf(literal) {
  if (LEAVES.has(literal)) return [literal];
  if (LEAVES.has(literal + "One") && LEAVES.has(literal + "Other")) return [literal + "One", literal + "Other"];
  return null;
}

/** Every string literal in `source` that looks like a TEXT key (a dotted path
 *  starting at a TEXT group). */
function keyLiterals(source) {
  const found = [];
  for (const m of source.matchAll(/(["'`])([a-z][A-Za-z]*(?:\.[A-Za-z0-9]+)+)\1/g)) {
    const literal = m[2];
    if (!GROUPS.has(literal.split(".")[0])) continue;
    if (/\.(json|js|html)$/.test(literal)) continue;
    found.push(literal);
  }
  return found;
}

test("every text is a single string", () => {
  assert.ok(LEAVES.size > 100);
  for (const [key, value] of LEAVES) assert.ok(value.length > 0, key);
});

test("fmt fills placeholders and throws on a missing value", () => {
  assert.equal(fmt("{a} of {b}", { a: 1, b: 2 }), "1 of 2");
  assert.equal(fmt("no placeholders"), "no placeholders");
  assert.throws(() => fmt("{a} of {b}", { a: 1 }), /missing value "b"/);
  assert.throws(() => fmt("{a}", { a: undefined }), /missing value "a"/);
});

test("raw and t reject unknown keys and keys that are not a text", () => {
  assert.equal(raw("page.uploadButton"), "Upload a mod");
  assert.throws(() => raw("page.nope"), /unknown key/);
  assert.throws(() => raw("nope.nope"), /unknown key/);
  assert.throws(() => raw("page"), /not a text/);
  assert.throws(() => raw("page.__proto__"), /unknown key/);
  assert.equal(t("catalog.countFiltered", { shown: 1, total: 3 }), "1 of 3 shown");
  assert.equal(t(plural(1, "catalog.count"), { count: 1 }), "1 mod available");
  assert.equal(t(plural(0, "catalog.count"), { count: 0 }), "0 mods available");
});

test("every data-text key in index.html exists and takes no values", () => {
  const used = [...html.matchAll(/\sdata-text(?:-[a-z-]+)?="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(used.length >= 10, "index.html uses data-text attributes");
  for (const key of used) {
    assert.ok(LEAVES.has(key), `index.html: unknown text key ${key}`);
    assert.deepEqual(placeholders(LEAVES.get(key)), [], `index.html: ${key} has placeholders a static element cannot fill`);
  }
});

test("applyText fills text and attributes, then marks the document ready", () => {
  const element = (attrs) => ({
    attributes: Object.entries(attrs).map(([name, value]) => ({ name, value })),
    attrs: {},
    textContent: "",
    setAttribute(name, value) { this.attrs[name] = value; },
  });
  const a = element({ "data-text": "page.uploadButton", id: "x" });
  const b = element({ "data-text-placeholder": "page.searchPlaceholder", "data-text-aria-label": "page.searchLabel" });
  const added = [];
  const root = element({});
  root.classList = { add: (c) => added.push(c) };
  root.querySelectorAll = () => [a, b];
  applyText({ documentElement: root });
  assert.equal(a.textContent, "Upload a mod");
  assert.equal(b.attrs.placeholder, TEXT.page.searchPlaceholder);
  assert.equal(b.attrs["aria-label"], TEXT.page.searchLabel);
  assert.deepEqual(added, ["text-ready"]);
  const bad = element({ "data-text": "page.missing" });
  root.querySelectorAll = () => [bad];
  assert.throws(() => applyText({ documentElement: root }), /unknown key/);
});

test("index.html holds no hard-coded visible text", () => {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|svg|noscript)\b[\s\S]*?<\/\1>/g, "")
    .replace(/<head>[\s\S]*?<\/head>/, (head) => head.replace(/<title\b[^>]*>([\s\S]*?)<\/title>/, (m, inner) => {
      assert.equal(inner.trim(), "", "the <title> is filled from text.js");
      return "";
    }));
  const text = body.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, "").trim();
  assert.equal(text, "", "text nodes outside script/style/svg must come from text.js");
  const tags = [...body.matchAll(/<[a-z][^>]*>/gi)].map((m) => m[0]);
  for (const tag of tags) {
    assert.doesNotMatch(tag, /\s(title|aria-label|placeholder|alt|value)="[^"]+"/, `hard-coded attribute text in ${tag}`);
  }
});

test("every key the scripts reference exists", () => {
  let checked = 0;
  for (const { file, source } of sources) {
    for (const literal of keyLiterals(source)) {
      assert.ok(keysOf(literal), `${file}: unknown text key ${literal}`);
      checked++;
    }
  }
  assert.ok(checked > 60, `found ${checked} key references`);
});

test("each call passes every value its text needs", () => {
  let calls = 0;
  for (const { file, source } of sources) {
    for (const m of source.matchAll(/(?<![\w.])t\(/g)) {
      // the call's text up to its matching ")"
      let depth = 1;
      let i = m.index + m[0].length;
      for (; i < source.length && depth > 0; i++) {
        if (source[i] === "(") depth++;
        else if (source[i] === ")") depth--;
      }
      const call = source.slice(m.index, i);
      const keys = keyLiterals(call).flatMap((k) => keysOf(k) ?? []);
      if (keys.length === 0) continue;
      calls++;
      if (/\bvars\b/.test(call)) continue;
      for (const key of keys) {
        for (const name of placeholders(LEAVES.get(key))) {
          assert.match(call, new RegExp(`\\b${name}\\b`), `${file}: ${key} needs {${name}} in ${call.replace(/\s+/g, " ")}`);
        }
      }
    }
  }
  assert.ok(calls > 60, `checked ${calls} calls`);
});

test("every text a script builds a key for at run time exists", () => {
  for (const status of [202, 400, 401, 411, 413, 429, 502, 503]) {
    assert.ok(LEAVES.has(`errors.upload.${status}`), `errors.upload.${status}`);
  }
  for (const key of ["errors.whoami.401", "errors.redeem.404", "errors.redeem.410.used", "errors.redeem.410.expired",
    "errors.network", "errors.serverError", "errors.unexpected"]) {
    assert.ok(LEAVES.has(key), key);
  }
  assert.deepEqual(placeholders(TEXT.errors.serverError), ["status"]);
  assert.deepEqual(placeholders(TEXT.errors.unexpected), ["status"]);
});

test("Worker replies get the page's own wording by status, with a generic fallback", async () => {
  assert.equal(statusMessage(429), TEXT.errors.upload["429"]);
  assert.equal(statusMessage(404), "Unexpected response (HTTP 404). Please try again.");
  assert.equal(statusMessage(500), "Server error (HTTP 500). Please try again.");
  assert.equal(statusMessage("network"), TEXT.errors.network);

  const reply = (status, body) => async () => ({ status, json: async () => body });
  const worker = "worker-side text that must never reach the user";
  const whoami401 = await checkToken("u", "t", reply(401, { error: worker }));
  assert.equal(whoami401.message, TEXT.errors.whoami["401"]);
  const whoami503 = await checkToken("u", "t", reply(503, { error: worker }));
  assert.equal(whoami503.message, "Server error (HTTP 503). Please try again.");
  const code = "lc_" + "a".repeat(20);
  assert.equal((await redeemCode("u", code, reply(404, { error: worker }))).message, TEXT.errors.redeem["404"]);
  assert.equal((await redeemCode("u", code, reply(410, { error: worker, reason: "used" }))).message, TEXT.errors.redeem["410"].used);
  assert.equal((await redeemCode("u", code, reply(410, { error: worker, reason: "expired" }))).message, TEXT.errors.redeem["410"].expired);
  assert.equal((await redeemCode("u", code, reply(429, { error: worker }))).message, "Unexpected response (HTTP 429). Please try again.");
});
