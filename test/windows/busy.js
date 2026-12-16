// Temporary: keeps that many programs busy.
import { spawn } from "node:child_process";
for (let n = 0; n < Number(process.argv[2]); n++) spawn(process.execPath, ["-e", "for (;;) {}"], { stdio: "ignore", detached: true }).unref();
