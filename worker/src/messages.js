// The Worker's wording: bot-text.json, bundled into the Worker at deploy time.

import table from "../../bot-text.json" with { type: "json" };
import { createText } from "./text.js";

export const text = createText(table);
