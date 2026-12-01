/**
 * Git guard for the runner. An agent may commit its work (a Kiro Workflow did, on a first IDE run).
 * The runner resets the code with git, so commits made during a run are undone with `git reset --soft`:
 * the files stay as they are, the branch goes back to where the run started, and the commits remain in
 * `git reflog` if anyone wants them.
 */
import { execFileSync } from "node:child_process";

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

/** Current commit, or undefined outside a git repository. */
export function headCommit(cwd: string): string | undefined {
  try { return git(cwd, ["rev-parse", "HEAD"]); } catch { return undefined; }
}

/** One-line subjects of the commits made since `startHead`, newest first. */
export function commitsSince(cwd: string, startHead: string): string[] {
  try { return git(cwd, ["log", "--format=%h %s", `${startHead}..HEAD`]).split("\n").filter(Boolean); } catch { return []; }
}

/**
 * If the branch moved forward from `startHead`, move it back (files untouched) and return the commits
 * that were undone. Returns [] when nothing was committed, or when `startHead` is no longer an ancestor
 * (the agent switched branches or rewrote history: then nothing is changed).
 */
export function undoAgentCommits(cwd: string, startHead: string): string[] {
  const head = headCommit(cwd);
  if (!head || head === startHead) return [];
  try { git(cwd, ["merge-base", "--is-ancestor", startHead, head]); } catch { return []; }
  const commits = commitsSince(cwd, startHead);
  git(cwd, ["reset", "--soft", startHead]);
  return commits;
}
