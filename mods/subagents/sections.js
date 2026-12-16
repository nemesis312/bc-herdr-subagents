// The panel's sections: their order, and which ones are on. No Herdr imports, so Node can test it.

export const NAMES = { agents: "Agents", limits: "Plan limits", usage: "Model usage", messages: "Your messages" };
// What you typed shows only if you ask for it.
const DEFAULT = Object.keys(NAMES).map((id) => ({ id, on: id !== "messages" }));

/** The sections as { id, on }, top to bottom, from whatever was saved. What this version doesn't know is ignored, and
 *  what is missing goes last. One that doesn't say whether it's on is as it is by default. */
export function readSections(saved) {
  const found = new Map();
  for (const each of Array.isArray(saved) ? saved : []) {
    const usual = DEFAULT.find(({ id }) => id === each?.id);
    if (usual && !found.has(usual.id)) found.set(usual.id, { id: usual.id, on: typeof each.on === "boolean" ? each.on : usual.on });
  }
  for (const each of DEFAULT) if (!found.has(each.id)) found.set(each.id, { ...each });
  return [...found.values()];
}

// These return the same list when nothing changes, so nothing is saved then.

/** `by` is -1 for up and 1 for down. */
export function moveSection(list, id, by) {
  const from = list.findIndex((each) => each.id === id), to = from + by;
  if (!list[from] || !list[to]) return list;
  const moved = [...list];
  [moved[from], moved[to]] = [moved[to], moved[from]];
  return moved;
}

export const switchSection = (list, id) => list.map((each) => (each.id === id ? { ...each, on: !each.on } : each));

export const isDefault = (list) => list.every((each, i) => each.id === DEFAULT[i].id && each.on === DEFAULT[i].on);
export const resetSections = (list) => (isDefault(list) ? list : readSections());
