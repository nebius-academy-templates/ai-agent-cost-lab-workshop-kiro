/**
 * Usage for Kiro CLI sessions. Kiro bills in credits and exposes no token counts: neither the
 * session store, the headless stream (`--output-format stream-json`), nor the telemetry export
 * carries input/output/cache tokens (checked on kiro-cli 3.5.0, 2026-11-23). So a Kiro run is
 * measured in credits, plus the MCP traffic it pulled into the conversation.
 *
 * Kiro keeps every session in ~/.kiro/sessions/<hash>/sess_<id>/ (KIRO_HOME overrides ~/.kiro):
 *   session.json    { id, createdAt, workspacePaths, modelId, ... }
 *   messages.jsonl  one JSON record per line; payload.type is one of
 *                     usage_summary  { promptTurnSummaries: [{ unit: "credit", usage }], requestIds }
 *                     tool_call      { toolCallId, toolName, args }
 *                     tool_result    { toolCallId, content }
 *
 * MCP tools appear in three forms. With Tool Search (the V3 default) the model loads the schema with
 * `load_resource`, then runs the tool through `tool_call` with args.tool_id `tool::<server>::<tool>`.
 * A directly exposed MCP tool is named `@<server>/<tool>` or `mcp_<server>_<tool>`.
 *
 * Built-in limit: Kiro replaces any tool result over 30,000 characters with a preview (first and last
 * 500 characters) and saves the full output under <session>/tool-outputs/, which the agent can read
 * with shell commands. The preview starts `The output from "mcp_<server>_<tool>" (37,040 chars)
 * exceeded the 30,000-char limit`. Observed on kiro-cli 3.5.0; not in the Kiro docs, no setting found.
 * So for MCP we record both what the server sent (mcpRawChars) and what reached the model (mcpChars),
 * plus the follow-up reads of the saved files (mcpSpillReads / mcpSpillChars).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Snapshot } from "./_lib.js";

const KIRO_HOME = process.env.KIRO_HOME || join(homedir(), ".kiro");
const SESSIONS_DIR = join(KIRO_HOME, "sessions");

/** List price of one plan credit (all Kiro plans: $20 = 1,000 credits ... $200 = 10,000). */
export const USD_PER_CREDIT = 0.02;
/** Price of one add-on credit, used beyond the plan allocation. */
export const USD_PER_ADDON_CREDIT = 0.04;

export interface KiroUsage {
  sessionIds: string[];
  model: string;
  credits: number;
  requests: number;
  toolCalls: number;
  mcpCalls: number;
  /** Characters of MCP tool results that reached the model (a preview when Kiro truncated them). */
  mcpChars: number;
  /** Characters the MCP servers actually returned, before Kiro's 30,000-char limit. */
  mcpRawChars: number;
  /** MCP results Kiro replaced with a preview because they exceeded its limit. */
  mcpOverflows: number;
  /** Tool calls that read a saved full MCP output back, and the characters they returned. */
  mcpSpillReads: number;
  mcpSpillChars: number;
  /** Calls of the workshop CLI (tools/acme.mjs, CLI lever) and the characters they printed. */
  cliCalls: number;
  cliChars: number;
  /** `run_workflow` calls: the agent handed the task to a Kiro Workflow (plan, implement and review sessions). */
  workflowCalls: number;
  /** True when any chat of the run had Workflows switched on in the Kiro settings. */
  workflowsEnabled: boolean;
  snapshot: Snapshot;
}

interface SessionRecord {
  payload?: {
    type?: string;
    promptTurnSummaries?: { unit?: string; usage?: number }[];
    requestIds?: string[];
    toolCallId?: string;
    toolName?: string;
    args?: { tool_id?: unknown };
    content?: unknown;
  };
}

/** True when a tool_call record runs an MCP tool, whichever form Kiro used to name it. */
export function isMcpCall(toolName: string, args?: { tool_id?: unknown }): boolean {
  if (toolName.startsWith("@") || toolName.startsWith("mcp_")) return true;
  return toolName === "tool_call" && typeof args?.tool_id === "string" && /^tool::[^:]+::.+/.test(args.tool_id);
}

const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (content === undefined || content === null) return "";
  return JSON.stringify(content);
};

/** Size the server sent, read from Kiro's truncation notice; undefined when the result was not cut. */
export function overflowRawChars(text: string): number | undefined {
  const m = /^The output from "[^"]+" \(([\d,]+) chars\) exceeded the [\d,]+-char limit/.exec(text);
  return m ? Number(m[1]?.replace(/,/g, "")) : undefined;
}

/**
 * True when a built-in tool call reads a saved full MCP output back. Agents reach it in several
 * ways, e.g. `cd <session>/tool-outputs/; python3 … open('mcp_jira_….txt')`, so the folder and the
 * file name are matched separately.
 */
export function isSpillRead(args: string): boolean {
  return args.includes("tool-outputs") && /mcp_[A-Za-z0-9_-]+\.txt/.test(args);
}

/** Path of the full output Kiro saved for a truncated result, read from its preview text. */
export function savedOutputPath(preview: string): string | undefined {
  return /'([^']*tool-outputs[\\/][^']+)'/.exec(preview)?.[1];
}

/**
 * Size in characters (as JSON) of every field down to `maxDepth` levels, largest first.
 * Used by kiro:inspect to show which parts of an MCP response are the bloat.
 */
export function fieldSizes(value: unknown, maxDepth = 2, prefix = ""): { path: string; chars: number }[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [];
  const out: { path: string; chars: number }[] = [];
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    out.push({ path, chars: JSON.stringify(v ?? null).length });
    if (maxDepth > 1) out.push(...fieldSizes(v, maxDepth - 1, path));
  }
  return out.sort((a, b) => b.chars - a.chars);
}

/**
 * The output of `fieldSizes` as a two-level tree: the largest top-level fields, each with its largest
 * children indented below it. The tree shows which fields are containers (`fields` holds `comment`,
 * `attachment`, ...) and which are one block (`changelog`), so a participant picks names for
 * DROP_FIELDS knowing what they remove. Fields under `minShare` of the response are left out.
 */
export function fieldTree(sizes: { path: string; chars: number }[], topLimit = 8, childLimit = 4, minShare = 0.02): { path: string; name: string; chars: number; depth: 0 | 1 }[] {
  const rows: { path: string; name: string; chars: number; depth: 0 | 1 }[] = [];
  const total = sizes.filter((s) => !s.path.includes(".")).reduce((n, s) => n + s.chars, 0);
  const big = (s: { chars: number }): boolean => s.chars >= total * minShare;
  const tops = sizes.filter((s) => !s.path.includes(".") && big(s)).sort((a, b) => b.chars - a.chars).slice(0, topLimit);
  for (const t of tops) {
    rows.push({ path: t.path, name: t.path, chars: t.chars, depth: 0 });
    sizes
      .filter((s) => s.path.startsWith(`${t.path}.`) && !s.path.slice(t.path.length + 1).includes(".") && big(s))
      .sort((a, b) => b.chars - a.chars)
      .slice(0, childLimit)
      .forEach((c) => rows.push({ path: c.path, name: c.path.slice(t.path.length + 1), chars: c.chars, depth: 1 }));
  }
  return rows;
}

/** Which workshop levers are active, for labelling a Kiro run. */
export interface KiroLeverState {
  agentsChanged: boolean;
  steering: boolean;
  proxy: boolean;
  toolSurface: boolean;
  cli: boolean;
  subagent: boolean;
}

/** "baseline" when nothing is active, else the active levers joined by "+" (e.g. "hygiene+proxy"). */
export function kiroLeverLabel(s: KiroLeverState): string {
  const parts: string[] = [];
  if (s.agentsChanged) parts.push("hygiene");
  if (s.steering) parts.push("steering");
  if (s.proxy) parts.push("proxy");
  if (s.toolSurface) parts.push("tools");
  if (s.cli) parts.push("cli");
  if (s.subagent) parts.push("subagent");
  return parts.length > 0 ? parts.join("+") : "baseline";
}

/** Read which levers are active in the app folder (`apps/angular-demo`) of a git checkout. */
export function readKiroLeverState(appDir: string): KiroLeverState {
  const app = resolve(appDir);
  const kiro = join(app, ".kiro");
  let agentsChanged = false;
  try {
    const committed = execFileSync("git", ["show", "HEAD:./AGENTS.md"], { cwd: app, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    // Git may check out CRLF on Windows; line endings alone are not an instruction change.
    agentsChanged = readFileSync(join(app, "AGENTS.md"), "utf8").replace(/\r\n/g, "\n") !== committed.replace(/\r\n/g, "\n");
  } catch { /* no git or no AGENTS.md: treat as unchanged */ }
  const steeringDir = join(kiro, "steering");
  // The sub-agent lever ships its own steering rule; it does not count as the steering lever.
  const steering = existsSync(steeringDir) && readdirSync(steeringDir).some((f) => f.endsWith(".md") && f !== "delegate-ticket-reading.md");
  let proxy = false, toolSurface = false;
  try {
    const servers = (JSON.parse(readFileSync(join(kiro, "settings", "mcp.json"), "utf8")).mcpServers ?? {}) as Record<string, { url?: string; disabled?: boolean; disabledTools?: string[] }>;
    const entries = Object.values(servers);
    proxy = entries.some((s) => (s.url ?? "").includes(":9100"));
    const disabled = entries.filter((s) => s.disabled === true).length;
    toolSurface = entries.some((s) => (s.disabledTools ?? []).length > 0) || (disabled > 0 && disabled < entries.length);
  } catch { /* no workspace MCP config */ }
  return {
    agentsChanged,
    steering,
    proxy,
    toolSurface,
    cli: existsSync(join(kiro, "skills", "acme-cli", "SKILL.md")),
    subagent: existsSync(join(kiro, "agents", "ticket-reader.md")),
  };
}

type Totals = Omit<KiroUsage, "sessionIds" | "model" | "snapshot" | "workflowsEnabled">;

/** Sum one session's messages.jsonl. Exported for tests. */
export function summarizeMessages(lines: string[]): Totals {
  const t: Totals = { credits: 0, requests: 0, toolCalls: 0, mcpCalls: 0, mcpChars: 0, mcpRawChars: 0, mcpOverflows: 0, mcpSpillReads: 0, mcpSpillChars: 0, cliCalls: 0, cliChars: 0, workflowCalls: 0 };
  const mcpCallIds = new Set<string>();
  const spillCallIds = new Set<string>();
  const cliCallIds = new Set<string>();
  const results: { id: string; text: string }[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let record: SessionRecord;
    try { record = JSON.parse(line) as SessionRecord; } catch { continue; }
    const p = record.payload;
    if (!p) continue;
    if (p.type === "usage_summary") {
      for (const s of p.promptTurnSummaries ?? []) {
        if (s.unit === "credit" && typeof s.usage === "number") t.credits += s.usage;
      }
      t.requests += p.requestIds?.length ?? 0;
    } else if (p.type === "tool_call" && p.toolName) {
      t.toolCalls += 1;
      if (p.toolName === "run_workflow") t.workflowCalls += 1;
      if (isMcpCall(p.toolName, p.args)) {
        t.mcpCalls += 1;
        if (p.toolCallId) mcpCallIds.add(p.toolCallId);
      } else if (p.toolCallId && isSpillRead(JSON.stringify(p.args ?? {}))) {
        t.mcpSpillReads += 1;
        spillCallIds.add(p.toolCallId);
      } else if (p.toolCallId && JSON.stringify(p.args ?? {}).includes("acme.mjs")) {
        t.cliCalls += 1;
        cliCallIds.add(p.toolCallId);
      }
    } else if (p.type === "tool_result" && p.toolCallId) {
      results.push({ id: p.toolCallId, text: textOf(p.content) });
    }
  }
  for (const r of results) {
    if (mcpCallIds.has(r.id)) {
      const raw = overflowRawChars(r.text);
      t.mcpChars += r.text.length;
      t.mcpRawChars += raw ?? r.text.length;
      if (raw !== undefined) t.mcpOverflows += 1;
    } else if (spillCallIds.has(r.id)) {
      t.mcpSpillChars += r.text.length;
    } else if (cliCallIds.has(r.id)) {
      t.cliChars += r.text.length;
    }
  }
  return t;
}

export interface KiroSessionInfo {
  id: string;
  dir: string;
  createdAt: string;
  lastModifiedAt: string;
  model: string;
  workflowsEnabled: boolean;
}

/** A chat opened before the run and continued during it: its credits are not counted in the run. */
export function isContinuedSession(createdAt: string, lastModifiedAt: string, sinceMs: number): boolean {
  return Date.parse(createdAt) < sinceMs && Date.parse(lastModifiedAt) >= sinceMs;
}

/** Timestamp of the first user prompt of a session, or undefined if it has none yet. */
function firstPromptAt(sessionDir: string): string | undefined {
  try {
    for (const line of readFileSync(join(sessionDir, "messages.jsonl"), "utf8").split("\n")) {
      if (!line.includes('"type":"user"')) continue;
      const m = JSON.parse(line) as { timestamp?: string; payload?: { type?: string } };
      if (m.payload?.type === "user" && m.timestamp) return m.timestamp;
    }
  } catch { /* unreadable: fall back to createdAt */ }
  return undefined;
}

/**
 * Kiro sessions whose workspace is `appDir` and that started at or after `sinceMs`, oldest first.
 * Sub-agent sessions run in the same workspace, so they are included. With `continued`, returns
 * instead the chats opened BEFORE `sinceMs` and still used after it (IDE: a chat reused for a new run).
 */
export function findKiroSessions(appDir: string, sinceMs: number, continued = false): KiroSessionInfo[] {
  const workspacePath = (p: string): string => process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p);
  const want = workspacePath(appDir);
  const found: KiroSessionInfo[] = [];
  if (!existsSync(SESSIONS_DIR)) return found;
  for (const bucket of readdirSync(SESSIONS_DIR)) {
    const bucketDir = join(SESSIONS_DIR, bucket);
    if (!statSync(bucketDir).isDirectory()) continue;
    for (const sess of readdirSync(bucketDir)) {
      const meta = join(bucketDir, sess, "session.json");
      if (!existsSync(meta) || !existsSync(join(bucketDir, sess, "messages.jsonl"))) continue;
      let info: { id?: string; createdAt?: string; lastModifiedAt?: string; workspacePaths?: string[]; modelId?: string; workflowsEnabled?: boolean; _meta?: { kiro?: { settings?: { workflows?: { enabled?: boolean } } } } };
      try { info = JSON.parse(readFileSync(meta, "utf8")); } catch { continue; }
      // The IDE creates the session when the chat panel opens, possibly before the run started:
      // the first prompt is what marks the start of the run.
      const created = firstPromptAt(join(bucketDir, sess)) ?? info.createdAt ?? "";
      const modified = info.lastModifiedAt ?? created;
      if (continued ? !isContinuedSession(created, modified, sinceMs) : Date.parse(created) < sinceMs) continue;
      if (!(info.workspacePaths ?? []).some((p) => workspacePath(p) === want)) continue;
      found.push({ id: info.id ?? sess, dir: join(bucketDir, sess), createdAt: created, lastModifiedAt: modified, model: info.modelId ?? "", workflowsEnabled: info.workflowsEnabled ?? info._meta?.kiro?.settings?.workflows?.enabled ?? false });
    }
  }
  return found.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/**
 * Kiro usage of every session started in `appDir` at or after `sinceMs`. A headless run is one
 * session; an interactive run where the participant restarted Kiro can be several.
 */
export function parseKiroSession(appDir: string, sinceMs: number): KiroUsage {
  const usage: KiroUsage = {
    sessionIds: [], model: "", credits: 0, requests: 0, toolCalls: 0,
    mcpCalls: 0, mcpChars: 0, mcpRawChars: 0, mcpOverflows: 0, mcpSpillReads: 0, mcpSpillChars: 0,
    cliCalls: 0, cliChars: 0, workflowCalls: 0, workflowsEnabled: false,
    snapshot: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, totalTokens: 0, totalCost: 0 },
  };
  if (!existsSync(SESSIONS_DIR)) {
    console.log(`  ⚠️  no Kiro session store at ${SESSIONS_DIR}`);
    return usage;
  }
  for (const sess of findKiroSessions(appDir, sinceMs)) {
    const s = summarizeMessages(readFileSync(join(sess.dir, "messages.jsonl"), "utf8").split("\n"));
    usage.sessionIds.push(sess.id);
    usage.model = usage.model || sess.model;
    usage.workflowsEnabled = usage.workflowsEnabled || sess.workflowsEnabled;
    for (const k of Object.keys(s) as (keyof typeof s)[]) usage[k] += s[k];
  }
  const want = resolve(appDir);
  usage.snapshot.totalCost = usage.credits * USD_PER_CREDIT;
  if (usage.sessionIds.length === 0) console.log(`  ⚠️  no Kiro session found for ${want} since ${new Date(sinceMs).toISOString()}`);
  return usage;
}
