import assert from "node:assert/strict";
import test from "node:test";
import { Sessions } from "../mods/subagents/session.js";

const sessions = () => { let made = 0; return new Sessions(() => ({ number: ++made })); };
const ok = (id) => ({ state: "ok", session: { id } });

test("one collector per terminal, until its pane is gone", () => {
  const all = sessions(), first = all.get("t5");
  assert.equal(all.get("t6").collector.number, 2);
  all.prune([{ terminal: "t5" }, { terminal: "t6" }, { terminal: null }]);
  assert.equal(all.get("t5"), first);
  all.prune([{ terminal: "t6" }, { terminal: "vps/t5" }]);
  assert.equal(all.get("t6").collector.number, 2);
  assert.equal(all.get("t5").collector.number, 3);
});

test("only terminals on this machine get a collector", () => {
  const all = sessions();
  assert.equal(all.get("vps/t5").collector, null);
  assert.match(all.get("vps/t5").message, /another machine/);
  assert.equal(all.get(undefined).collector, null);
  assert.match(all.get(undefined).message, /No Claude/);
  assert.equal(all.get("t5").message, "Loading…");
});

test("the selection and the open boxes last as long as the session", () => {
  const session = sessions().get("t5");
  const state = () => [session.selected, [...session.open], session.message, Boolean(session.data)];
  session.take(ok("a"));
  session.selected = "x";
  session.open.add("main");
  session.take({ state: "unreadable" });
  assert.deepEqual(state(), ["x", ["main"], "Can't read this session.", false]);
  session.take({ state: "loading" });
  assert.deepEqual(state(), ["x", ["main"], "Loading…", false]);
  session.take({ state: "none" });
  session.take(ok("a"));
  assert.deepEqual(state(), ["x", ["main"], null, true]);
  session.take(ok("b"));
  assert.deepEqual(state(), ["main", [], null, true]);
});

test("the messages that are open last as long as the session, and go when the section is turned off", () => {
  let on = true;
  const all = new Sessions(() => ({ showMessages: (is) => is !== on && ((on = is), true) })), session = all.get("t5"), state = () => [session.opened.size, session.showsAll];
  const show = () => { session.opened.add("1"); session.showsAll = true; };
  session.take(ok("a"));
  show();
  for (const result of [ok("a"), { state: "unreadable" }, ok("a")]) session.take(result);
  assert.deepEqual([all.showMessages(true), state()], [false, [1, true]]);
  session.take(ok("b"));
  assert.deepEqual(state(), [0, false]);
  show();
  assert.deepEqual([all.showMessages(false), all.showMessages(false), state()], [true, false, [0, false]]);
});

test("each reason why Windows can't read a session has its words, and the rest say the same as ever", () => {
  const CANT_READ = "Can't read this session.";
  assert.equal(new Sessions(() => "wsl").get("t5").message, "The subagents panel doesn't support WSL yet.");
  for (const [problem, said] of [["forbidden", /^This PC doesn't allow PowerShell scripts/], ["marked", /^Windows blocked one of this panel's files/], ["failed", CANT_READ], [null, CANT_READ], [undefined, CANT_READ]]) {
    const session = new Sessions(() => ({ problem })).get("t5");
    session.take({ state: "unreadable" });
    assert.match(session.message, typeof said === "string" ? new RegExp(`^${said}$`) : said);
    session.take(ok("a"));
    assert.equal(session.message, null);
  }
});
