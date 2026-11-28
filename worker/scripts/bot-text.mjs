// The wording of the Node scripts: bot-text.json read from the repo root.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createText } from "../src/text.js";

export const table = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../bot-text.json", import.meta.url)), "utf8"));
export const text = createText(table);
