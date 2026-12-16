// Adds a shortcut to the contents of keys.json, unless something already uses that key.

/** Each system's own, as in the gallery's keys.json, which has both. */
export const keyFor = (platform) => (platform === "darwin" ? "cmd-shift-a" : "ctrl-shift-a");

const same = (key) => key.toLowerCase().split("-").sort().join("-"); // Modifiers can come in any order.

/** `keys` is the new contents, or null when there is nothing to write. `taken` says what else uses the key. */
export function addKey(keys, key, action) {
  const uses = Object.entries(keys).flatMap(([section, bindings]) =>
    Object.entries(bindings).filter(([each]) => same(each) === same(key)).map(([, bound]) => ({ section, bound })));
  const taken = uses.find(({ bound }) => bound !== action);
  if (uses.length) return { keys: null, taken };
  // First, so it's one new line in the file.
  return { keys: { ...keys, global: { [key]: action, ...keys.global } } };
}
