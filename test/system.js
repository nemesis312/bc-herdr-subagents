// What the shared tests need from the system they run on. Both files have the same exports.
const system = await import(process.platform === "win32" ? "./system-windows.js" : "./system-mac.js");
export const { CANT_LOCK, HARD_FILE, NAMES, Reader, TWO_REFRESHES, cantList, exec, folderName, linesOf, lock, lookUp, onlyRuns, unlock } = system;

export let claude, print, other;
export const startClaudes = () => system.startClaudes(() => { ({ claude, print, other } = system); });
