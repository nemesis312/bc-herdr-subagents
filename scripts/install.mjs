// Installs the subagents mod into the Herdr app. Safe to run again: each step skips what is already done.
// Herdr must be running. See README.md for what it changes and how to undo it.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { addKey, keyFor } from "./keys.mjs";

const source = join(dirname(fileURLToPath(import.meta.url)), "..", "mods", "subagents");
const home = process.env.HERDR_APP_HOME || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "herdr-app");
const at = (...parts) => join(home, ...parts);
const KEY = keyFor(process.platform), ACTION = "mod.open:subagents";

const herdr = (...args) => execFileSync("herdr-app", args, { encoding: "utf8" });
const say = (text) => console.log(`• ${text}`);

if (!existsSync(at("mods"))) throw new Error(`No Herdr app folder at ${home}`);
herdr("status"); // Fails here, before any change, when Herdr isn't running.

// 1. The mod.
const target = at("mods", "subagents");
const isNew = !existsSync(target);
// Not cpSync(): on Windows it writes elsewhere when the path has accents, as a user's name can.
mkdirSync(target, { recursive: true });
for (const name of readdirSync(source)) copyFileSync(join(source, name), join(target, name));
if (process.platform === "win32") {
  // Windows marks what a browser downloads, also when it's copied, and then PowerShell refuses this one. Whoever runs the
  // installer has already decided to trust it.
  try { unlinkSync(`${join(target, "reader.ps1")}:Zone.Identifier`); say("reader.ps1 was marked as downloaded, and now it isn't"); } catch { /* It has no mark. */ }
}
if (isNew) await wait(5000); // Herdr takes a few seconds to notice a new folder, and nothing says when it has.
herdr("check", target);
say("subagents installed");

// 2. The shortcut.
const keysPath = at("keys.json");
const { keys, taken } = addKey(JSON.parse(readFileSync(keysPath, "utf8")), KEY, ACTION);
if (keys) {
  const backup = at(`keys.json.before-subagents-${Date.now()}`);
  copyFileSync(keysPath, backup);
  writeFileSync(keysPath, JSON.stringify(keys, null, 2) + "\n");
  say(`${KEY} added (backup: ${backup})`);
} else if (taken) console.warn(`! ${KEY} is already bound to ${JSON.stringify(taken.bound)} in "${taken.section}"; left as it is`);
else say(`${KEY} already set`);
