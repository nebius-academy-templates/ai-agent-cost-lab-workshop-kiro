/**
 * Local metrics record — appends every workshop run measurement to a git-ignored JSONL file.
 *
 * Usage:
 *   import { recordWorkshopMetric } from "./metrics.js";
 *   recordWorkshopMetric({ run: 4, agent: "kiro", user: "kirill", ... });
 */
import { mkdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dirname, "..");

const MEASURE_DIR = process.env.MEASURE_DIR || join(REPO_ROOT, ".measurements");
const MEASURE_FILE = join(MEASURE_DIR, "metrics.jsonl");

export interface WorkshopMetric {
  run: number;            // 1, 2, or 3
  agent: string;          // "kiro"
  user: string;           // git user name
  task: string;           // task identifier (e.g. "catalog-search")
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  totalCost: number;
  gatePassed: boolean;
  lever?: string;         // "baseline" | "hygiene" | "proxy" | "hooks" — which Run 3 lever (or stage)
  // Kiro bills in credits and exposes no tokens: token fields are 0, totalCost = credits × $0.02.
  credits?: number;
  requests?: number;
  toolCalls?: number;
  mcpCalls?: number;
  mcpChars?: number;      // MCP result chars that reached the model
  mcpRawChars?: number;   // MCP result chars the servers sent (before Kiro's 30K-char limit)
  mcpOverflows?: number;  // MCP results Kiro cut to a preview
  mcpSpillReads?: number; // reads of the saved full outputs
  mcpSpillChars?: number;
  cliCalls?: number;      // calls of the workshop CLI (CLI lever)
  cliChars?: number;
  model?: string;
  effort?: string;        // WORKSHOP_KIRO_EFFORT, or "default"
  surface?: string;       // Kiro: "cli" (headless or second terminal) or "ide" (npm run kiro:run:ide)
}

export function recordWorkshopMetric(m: WorkshopMetric): void {
  try {
    mkdirSync(MEASURE_DIR, { recursive: true });
    const record = { ts: new Date().toISOString(), metric: m };
    appendFileSync(MEASURE_FILE, JSON.stringify(record) + "\n", "utf8");
    console.log(`  💾 Recorded → .measurements/metrics.jsonl`);
  } catch (err: any) {
    console.log(`  ⚠️  Local record failed: ${err?.message?.substring(0, 80)}`);
  }
}
