/** Tests for the git guard.  npm run test:usage */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitsSince, headCommit, undoAgentCommits } from "./git-guard.js";

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), "guard-"));
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "one\n");
  git("add", "-A");
  git("commit", "-qm", "start");
  return dir;
}
const commit = (dir: string, text: string, msg: string): void => {
  writeFileSync(join(dir, "a.txt"), text);
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", msg], { cwd: dir, stdio: "ignore" });
};

test("undoAgentCommits: nothing committed means nothing undone", () => {
  const dir = repo();
  const start = headCommit(dir) as string;
  assert.deepEqual(undoAgentCommits(dir, start), []);
  assert.equal(headCommit(dir), start);
});

test("undoAgentCommits: agent commits are undone, the files keep the agent's content", () => {
  const dir = repo();
  const start = headCommit(dir) as string;
  commit(dir, "two\n", "fix");
  commit(dir, "three\n", "test");
  assert.deepEqual(commitsSince(dir, start).map((c) => c.split(" ").slice(1).join(" ")), ["test", "fix"]);
  assert.deepEqual(undoAgentCommits(dir, start).length, 2);
  assert.equal(headCommit(dir), start);
  assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "three\n");
});

test("undoAgentCommits: outside a git repository it does nothing", () => {
  assert.equal(headCommit(mkdtempSync(join(tmpdir(), "nogit-"))), undefined);
});
