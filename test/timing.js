// Whether something is slow, on a computer that may be slow itself. Starting a program, as every real run does, can take
// many times longer while the computer is busy, so a limit in seconds alone says little.
import assert from "node:assert/strict";

/** How long each of these takes, in ms: the best of three, in turns. A busy computer can slow down any single one, and one
 *  that is really slow is slow each time. */
export async function timesOf(cases) {
  const best = {};
  for (let n = 0; n < 3; n++) for (const [name, run] of Object.entries(cases)) {
    const started = performance.now();
    await run();
    best[name] = Math.min(best[name] ?? Infinity, performance.now() - started);
  }
  return best;
}
/** Checks that none of those takes longer than `least` ms or, on a slow computer, than `most` times what `small` takes. */
export async function areSoon({ small, ...cases }, least, most) {
  const { small: usual, ...best } = await timesOf({ small, ...cases });
  for (const [name, ms] of Object.entries(best)) assert.ok(ms < Math.max(least, most * usual), `${name}: ${ms} ms, and ${usual} ms for a small one`);
}
