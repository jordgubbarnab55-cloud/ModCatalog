// Fills the `{name}` placeholders of the bot's wording table (bot-text.json
// at the repo root). `{{` and `}}` are literal braces. A key or a value that
// is missing throws.

export function createText(table) {
  return function text(key, values = {}) {
    const [group, name] = key.split(".");
    const template = table[group] && table[group][name];
    if (typeof template !== "string") throw new Error(`bot-text.json has no "${key}"`);
    return template.replace(/\{\{|\}\}|\{(\w+)\}/g, (m, id) => {
      if (id === undefined) return m[0];
      if (!(id in values)) throw new Error(`bot-text "${key}" needs a value for {${id}}`);
      return String(values[id]);
    });
  };
}
