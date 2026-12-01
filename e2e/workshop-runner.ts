/**
 * Workshop runner (Kiro edition): one measured run of the JIRA-0321 task.
 *
 *   npm run kiro:run       headless: the runner starts `kiro-cli` itself with workshop/facilitator/PROMPT.md
 *   npm run kiro:run:ide   Kiro IDE: open apps/angular-demo, start a NEW chat, paste the prompt
 *
 * Both reset the catalog code, wait for the agent, read the credits of the chats started in
 * apps/angular-demo since the run began (~/.kiro/sessions, see usage-kiro.ts), grade the fix with the
 * quality gate, record the run in .measurements/metrics.jsonl and reset the code again.
 * Kiro reports credits, not tokens: cost = credits x $0.02 ($0.04 for add-on credits).
 * Options: --model <id>, --effort <level> (or WORKSHOP_KIRO_MODEL / WORKSHOP_KIRO_EFFORT); not used in IDE mode.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { writeFileSync, readFileSync, existsSync, mkdirSync, readdirSync, rmSync, copyFileSync, createWriteStream } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { resetScenario, verify, fmt } from "./_lib.js";
import { recordWorkshopMetric } from "./metrics.js";
import { StreamLogger } from "./stream-log.js";
import { commitsSince, headCommit, undoAgentCommits } from "./git-guard.js";
import { findKiroSessions, kiroLeverLabel, parseKiroSession, readKiroLeverState, type KiroUsage } from "./usage-kiro.js";

const REPO_ROOT = join(import.meta.dirname, "..");
const APP_DIR = join(REPO_ROOT, "apps", "angular-demo");
const SCENARIO = "catalog-pagination";
const RUN_NUM = "4";
const SAVE_DIR = join(REPO_ROOT, ".workshop");

const IDE_MODE = Boolean(process.env.WORKSHOP_IDE) || process.argv.includes("--ide");
const runCommand = IDE_MODE ? "npm run kiro:run:ide" : "npm run kiro:run";

/** Value of `--name <value>` on the command line (works on every shell), else the env fallback. */
function cliOption(name: string, envName: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  const fromArg = i >= 0 ? process.argv[i + 1] : undefined;
  return fromArg && !fromArg.startsWith("--") ? fromArg : process.env[envName] || undefined;
}
const KIRO_MODEL = cliOption("model", "WORKSHOP_KIRO_MODEL");
const KIRO_EFFORT = cliOption("effort", "WORKSHOP_KIRO_EFFORT");

/** The servers the workshop's Kiro config declares; trusted so a headless run never stops on a prompt. */
const KIRO_MCP_SERVERS = ["jira", "github", "confluence", "sentry", "testrail"];

function getGitUser(): string {
  try { return execFileSync("git", ["config", "user.name"], { encoding: "utf8" }).trim() || "unknown"; } catch { return "unknown"; }
}

/**
 * Roll back ALL agent edits in the app source, including stray new files, to `ref` (the commit the run
 * started from). Also removes `.agents/`, where Kiro Workflows leave their task files: a leftover
 * review.json from an earlier run could end the next run early.
 */
function cleanApp(ref = "HEAD"): void {
  execFileSync("git", ["checkout", ref, "--", "apps/angular-demo/src"], { cwd: REPO_ROOT, stdio: "ignore" });
  execFileSync("git", ["clean", "-fdq", "apps/angular-demo/src"], { cwd: REPO_ROOT, stdio: "ignore" });
  rmSync(join(APP_DIR, ".agents"), { recursive: true, force: true });
}

function kiroFields(k: KiroUsage) {
  const { credits, requests, toolCalls, mcpCalls, mcpChars, mcpRawChars, mcpOverflows, mcpSpillReads, mcpSpillChars, cliCalls, cliChars, workflowCalls, model } = k;
  return { credits, requests, toolCalls, mcpCalls, mcpChars, mcpRawChars, mcpOverflows, mcpSpillReads, mcpSpillChars, cliCalls, cliChars, workflowCalls, model };
}

function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => { rl.close(); resolve(answer); });
  });
}

/** Files an earlier run left that the agent could read: its saved fix and the last grade. */
async function offerToDeleteLeftovers(): Promise<void> {
  if (!existsSync(SAVE_DIR)) return;
  const leftovers = readdirSync(SAVE_DIR).filter((f) => f.startsWith("agent-fix-run") || f.endsWith(".gate.json"));
  if (leftovers.length === 0) return;
  console.log("  ⚠  Left in .workshop/ by an earlier run (the agent can read them):");
  for (const f of leftovers) console.log(`    ${f}`);
  const answer = await ask("  Delete them before this run? [Y/n] ");
  if (/^n/i.test(answer.trim())) {
    console.log("  Kept: the agent may use them, so this run is not a clean measurement.\n");
    return;
  }
  for (const f of leftovers) rmSync(join(SAVE_DIR, f));
  console.log("  Deleted.\n");
}

const PROMPT_FILE = join(REPO_ROOT, "workshop", "facilitator", "PROMPT.md");
const promptText = (): string => readFileSync(PROMPT_FILE, "utf8").trim();

const TOTAL_STEPS = IDE_MODE ? 4 : 5;
let stepNo = 0;
/** Banner of the next step of the run, so the output reads as five (CLI) or four (IDE) clear parts. */
function step(title: string): void {
  stepNo += 1;
  console.log(`\n━━━ Step ${stepNo}/${TOTAL_STEPS}: ${title} ━━━`);
}

const mmss = (ms: number): string => `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

/**
 * Headless Kiro run: same prompt as every recorded run (workshop/facilitator/PROMPT.md), no human
 * input, 20 min limit. The events of Kiro are shown as they arrive (tool calls and its messages) and
 * saved to .workshop/kiro-run4.jsonl; usage is read afterwards from the session store.
 */
async function runKiroHeadless(prompt: string): Promise<void> {
  const trust = ["@builtin", ...KIRO_MCP_SERVERS.map((s) => `@${s}`)].join(",");
  const args = [
    "chat", "--agent-engine", "v3", "--output-format", "stream-json",
    "--trust-workspace", "--require-mcp-startup", `--trust-tools=${trust}`,
  ];
  if (KIRO_MODEL) args.push("--model", KIRO_MODEL);
  if (KIRO_EFFORT) args.push("--effort", KIRO_EFFORT);

  mkdirSync(SAVE_DIR, { recursive: true });
  const streamFile = join(SAVE_DIR, `kiro-run${RUN_NUM}.jsonl`);

  step("Starting Kiro CLI");
  console.log(`  kiro-cli ${args.join(" ")} "<the prompt>"`);
  console.log(`  folder: ${APP_DIR}`);

  step("Kiro is working");
  console.log("  (what Kiro does is listed below, one line per action; the raw stream is saved in .workshop/)");
  const started = Date.now();
  const log = new StreamLogger();
  const out = createWriteStream(streamFile);
  let stderr = "";
  let lastOutput = Date.now();
  const print = (lines: string[]): void => { for (const l of lines) console.log(l); if (lines.length) lastOutput = Date.now(); };

  const code = await new Promise<number | null>((resolve) => {
    const child = spawn("kiro-cli", [...args, prompt], { cwd: APP_DIR, stdio: ["ignore", "pipe", "pipe"] });
    let buffer = "";
    child.stdout.on("data", (chunk: Buffer) => {
      out.write(chunk);
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) print(log.feed(line, mmss(Date.now() - started)));
    });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    // A quiet minute (Kiro thinking, or a long tool call) must not look like a hang.
    const heartbeat = setInterval(() => {
      if (Date.now() - lastOutput >= 15000) { console.log(`  [${mmss(Date.now() - started)}] … still working`); lastOutput = Date.now(); }
    }, 5000);
    const timer = setTimeout(() => { console.log("  ⚠  20 minutes: stopping Kiro."); child.kill("SIGTERM"); }, 20 * 60 * 1000);
    child.on("error", (err) => { console.log(`  ⚠  kiro-cli failed to run: ${err.message}`); resolve(null); });
    child.on("close", (c) => {
      clearInterval(heartbeat); clearTimeout(timer);
      if (buffer.trim()) print(log.feed(buffer, mmss(Date.now() - started)));
      print(log.end(mmss(Date.now() - started)));
      out.end();
      resolve(c);
    });
  });

  const secs = Math.round((Date.now() - started) / 1000);
  if (code === 3) console.log("  ⚠  kiro-cli exit 3: an MCP server failed to start. Is `npm run setup` done and Docker running?");
  else if (code !== 0 && code !== null) console.log(`  ⚠  kiro-cli exit ${code}: ${stderr.trim().split("\n").slice(-3).join(" | ")}`);
  console.log(`\n  ⏱  Kiro finished in ${secs} s (${log.toolCalls} tool calls${log.status ? `, status: ${log.status}` : ""}). Stream saved to ${streamFile}`);
  if (log.report) {
    console.log("\n  Kiro's report:");
    for (const line of log.report.split("\n").slice(0, 12)) console.log(`    │ ${line}`);
  }
}

/** Best-effort copy to the clipboard (macOS, Windows, Linux with xclip or wl-copy). */
function copyToClipboard(text: string): boolean {
  const candidates: [string, string[]][] = process.platform === "darwin" ? [["pbcopy", []]]
    : process.platform === "win32" ? [["clip", []]]
    : [["wl-copy", []], ["xclip", ["-selection", "clipboard"]]];
  for (const [cmd, args] of candidates) {
    const r = spawnSync(cmd, args, { input: text });
    if (!r.error && r.status === 0) return true;
  }
  return false;
}

/** What to do in Kiro IDE; the runner then waits for Enter. */
function printIdeInstructions(prompt: string): void {
  const copied = copyToClipboard(prompt);
  console.log(`\n  ${copied ? "The prompt is on your clipboard. " : ""}Now, in Kiro IDE:`);
  console.log("  1. The IDE must have this folder open (not the repo root):");
  console.log(`       ${APP_DIR}`);
  console.log("  2. Open a NEW chat. A chat you used before would mix its credits with this run.");
  console.log("  3. Pick the model in the IDE model selector (default: Auto). Keep Workflows off.");
  console.log("  4. Paste the prompt above and let the agent finish its turn.");
  console.log("     (the agent does NOT run the gate: you grade it here after Enter.)");
}

/** Print the prompt that Kiro receives, so everyone sees what is being asked. */
function printPrompt(prompt: string): void {
  step("The prompt");
  console.log("  The same prompt for everyone (workshop/facilitator/PROMPT.md):\n");
  for (const line of prompt.split("\n")) console.log(`    │ ${line}`);
}

async function main() {
  const gitUser = getGitUser();
  console.log("\n═══════════════════════════════════════════");
  console.log(`  Kiro run (${IDE_MODE ? "IDE" : "CLI, headless"}) | User: ${gitUser}`);
  console.log("═══════════════════════════════════════════\n");

  if (IDE_MODE && (KIRO_MODEL || KIRO_EFFORT)) console.log("  ⚠  --model / --effort are ignored in IDE mode: use the model selector of the IDE.");

  await offerToDeleteLeftovers();
  const startHead = headCommit(REPO_ROOT);
  cleanApp();
  resetScenario();
  // The prompt says "Read @TASK.md": hand the task out if `npm run task` was skipped.
  const taskDest = join(APP_DIR, "TASK.md");
  if (!existsSync(taskDest)) {
    copyFileSync(join(REPO_ROOT, "workshop", "scenarios", SCENARIO, "TASK.md"), taskDest);
    console.log("  ℹ  apps/angular-demo/TASK.md was missing: copied it (same as `npm run task`).");
  }

  const runStart = Date.now();
  // Lets `npm run kiro:inspect` find every session of this run, sub-agents included.
  mkdirSync(SAVE_DIR, { recursive: true });
  writeFileSync(join(SAVE_DIR, "kiro-last-run.json"), JSON.stringify({ runStart, run: `run${RUN_NUM}` }) + "\n");

  const prompt = promptText();
  printPrompt(prompt);
  if (IDE_MODE) {
    printIdeInstructions(prompt);
    step("Waiting for Kiro IDE");
    await ask("  Press Enter here when the agent has finished its turn… ");
  } else {
    await runKiroHeadless(prompt);
  }

  step("Analysis");
  const kiro = parseKiroSession(APP_DIR, runStart);
  if (IDE_MODE && kiro.sessionIds.length === 0) {
    const reused = findKiroSessions(APP_DIR, runStart, true);
    console.error("\n  ❌ No new Kiro chat found for this run, so there is nothing to measure.");
    if (reused.length) console.error(`     You continued an older chat (${reused.map((r) => r.id).join(", ")}). Open a NEW chat for each run.`);
    else console.error("     Check that Kiro IDE has apps/angular-demo open (not the repo root) and that you sent the prompt.");
    if (!process.env.WORKSHOP_KEEP) { if (startHead) undoAgentCommits(REPO_ROOT, startHead); cleanApp(startHead ?? "HEAD"); resetScenario(); }
    console.error(`     The code was reset. Run again: ${runCommand}`);
    process.exit(1);
  }
  const usd = kiro.snapshot.totalCost;
  if (kiro.workflowCalls > 0) {
    console.log(`\n  ⚠  The agent started a Kiro Workflow (run_workflow): ${kiro.sessionIds.length} sessions, ${kiro.credits.toFixed(2)} credits. The run is labelled "workflow" and left out of your baseline.`);
    console.log("     Switch Workflows off in the Kiro settings for the workshop, then run again.");
  } else if (kiro.workflowsEnabled) {
    console.log("\n  ⚠  Workflows are switched on in your Kiro settings. The agent can hand the task to a Workflow, which costs several times more. Switch them off for the workshop.");
  }
  console.log(`\n  📊 Kiro usage (${kiro.sessionIds.length} session(s), model ${kiro.model || "?"}): ${kiro.credits.toFixed(2)} credits (~$${usd.toFixed(4)} at $0.02/credit, $0.04 for add-on credits)`);
  console.log(`     ${kiro.requests} model requests · ${kiro.toolCalls} tool calls · MCP ${kiro.mcpCalls} calls, ${fmt(kiro.mcpRawChars)} chars sent → ${fmt(kiro.mcpChars)} reached the model (${kiro.mcpOverflows} cut at 30K, ${kiro.mcpSpillReads} read back: ${fmt(kiro.mcpSpillChars)} chars)${kiro.cliCalls ? ` · CLI ${kiro.cliCalls} calls, ${fmt(kiro.cliChars)} chars` : ""}`);

  step("Grading");
  console.log("  Quality gate: reference tests, typecheck, lint\n");
  const gatePassed = verify();

  const leverBase = kiroLeverLabel(readKiroLeverState(APP_DIR));
  const levers = kiro.workflowCalls > 0 ? (leverBase === "baseline" ? "workflow" : `${leverBase}+workflow`) : leverBase;
  const d = kiro.snapshot;
  recordWorkshopMetric({
    run: Number(RUN_NUM), agent: "kiro", user: gitUser, task: SCENARIO, lever: levers,
    inputTokens: d.inputTokens, outputTokens: d.outputTokens,
    cacheReadTokens: d.cacheReadTokens, cacheWriteTokens: d.cacheCreationTokens,
    totalTokens: d.totalTokens, totalCost: d.totalCost, gatePassed,
    ...kiroFields(kiro), model: KIRO_MODEL || kiro.model, effort: KIRO_EFFORT || "default", surface: IDE_MODE ? "ide" : "cli",
  });

  console.log("\n━━━ THIS RUN ━━━");
  console.log(`  ${kiro.credits.toFixed(2)} credits | levers: ${levers} | model: ${kiro.model || "?"}`);
  console.log(`\n  Gate: ${gatePassed ? "✅ PASS" : "❌ FAIL"}`);

  // An agent may have committed its work: put the branch back where the run started (files untouched).
  const committed = startHead ? undoAgentCommits(REPO_ROOT, startHead) : [];
  if (committed.length) {
    console.log(`\n  ⚠  The agent made ${committed.length} git commit(s) during the run. They were undone (the code stays as the agent left it until the reset below):`);
    for (const c of committed) console.log(`       ${c}`);
    console.log("     They are still in `git reflog` if you want them. Add \"do not commit\" to your prompt if it keeps happening.");
  } else if (startHead && commitsSince(REPO_ROOT, startHead).length) {
    console.log("\n  ⚠  The branch changed during the run (the agent switched branch?). Check `git status` and `git branch`.");
  }

  // Keep what the agent wrote for review before rolling it back.
  try {
    const diff = execFileSync("git", ["diff", "--", "apps/angular-demo/src"], { cwd: REPO_ROOT, encoding: "utf8" });
    if (diff.trim()) writeFileSync(join(SAVE_DIR, `agent-fix-run${RUN_NUM}.diff`), diff);
  } catch { /* best effort */ }

  // Reset before any exit so even a failed run rolls back the agent's edits. WORKSHOP_KEEP=1 skips this.
  if (!process.env.WORKSHOP_KEEP) {
    cleanApp(startHead ?? "HEAD");
    resetScenario();
  }

  if (!gatePassed) {
    console.error(`\n  ⚠  Quality gate FAILED. Run again: ${runCommand}`);
    process.exit(1);
  }
  console.log("\n  ✅ Run measured. Compare all your runs: npm run kiro:summary");
}

main();
