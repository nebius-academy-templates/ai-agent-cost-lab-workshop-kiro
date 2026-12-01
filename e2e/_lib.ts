/**
 * Small helpers shared by the Kiro workshop runner.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dirname, "..");

/** Usage figures of a run. Kiro reports credits only, so the token fields stay 0 and totalCost is credits x $0.02. */
export interface Snapshot {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalTokens: number;
  totalCost: number;
}

/** Restore the buggy catalog code (the scenario baseline). */
export function resetScenario(): void {
  execFileSync(process.execPath, ["--import", "tsx", "workshop/cli/scenario-reset.ts"], { cwd: REPO_ROOT, stdio: "inherit" });
}

/** Run the quality gate (reference tests, typecheck, lint). */
export function verify(): boolean {
  try {
    execFileSync(process.execPath, ["--import", "tsx", "workshop/cli/scenario-verify.ts"], { cwd: REPO_ROOT, stdio: "inherit" });
    return true;
  } catch {
    return false;
  }
}

export function fmt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}
