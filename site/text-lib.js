// Reads site/text.js: `t` looks a text up by dotted key and fills its
// `{name}` placeholders, `applyText` fills the `data-text*` elements of a
// document. Both throw on an unknown key or a missing value, so a typo shows
// up at once instead of as blank text.

import { TEXT } from "./text.js";

/** Replaces each `{name}` in `template` with `vars.name`; throws when a value is missing. */
export function fmt(template, vars = {}) {
  return template.replace(/\{(\w+)\}/g, (_, name) => {
    if (vars[name] === undefined || vars[name] === null) throw new Error(`text: missing value "${name}" in "${template}"`);
    return String(vars[name]);
  });
}

/** The raw text at a dotted key such as "page.uploadButton". */
export function raw(key, texts = TEXT) {
  let node = texts;
  for (const part of String(key).split(".")) {
    if (node === null || typeof node !== "object" || !Object.hasOwn(node, part)) throw new Error(`text: unknown key "${key}"`);
    node = node[part];
  }
  if (typeof node !== "string") throw new Error(`text: key "${key}" is not a text`);
  return node;
}

/** The text at `key` with `vars` filled in. */
export function t(key, vars) {
  return fmt(raw(key), vars);
}

/** The key of the singular text when `count` is 1, else of the plural one:
 *  `plural(1, "catalog.count")` is "catalog.countOne". */
export function plural(count, base) {
  return base + (count === 1 ? "One" : "Other");
}

const ATTRIBUTE_PREFIX = "data-text";

/** Fills every element under `root` that has a `data-text` attribute (its
 *  text) or `data-text-<attribute>` (that attribute, e.g. `data-text-title`),
 *  then marks the document ready so the page can be shown. */
export function applyText(root = document) {
  const scope = root.documentElement ?? root;
  for (const node of [scope, ...scope.querySelectorAll("*")]) {
    for (const { name, value } of [...node.attributes]) {
      if (name !== ATTRIBUTE_PREFIX && !name.startsWith(ATTRIBUTE_PREFIX + "-")) continue;
      const text = t(value);
      if (name === ATTRIBUTE_PREFIX) node.textContent = text;
      else node.setAttribute(name.slice(ATTRIBUTE_PREFIX.length + 1), text);
    }
  }
  scope.classList.add("text-ready");
}
