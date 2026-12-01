/**
 * kiro:inspect — where did the credits of the last Kiro run go? (round 1 of the Kiro workshop)
 *
 *   npm run kiro:inspect                      # the last measured run (all its sessions, incl. sub-agents)
 *   npm run kiro:inspect -- --session <id>    # one given session
 *
 * Prints the credits per turn, every tool call with the size of what came back, the MCP results Kiro
 * cut at its 30,000-character limit, and, for each cut result, the largest fields of the full
 * response (read from the copy Kiro saved). Read-only: it never changes the session.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './_lib';
import { fieldSizes, fieldTree, findKiroSessions, isMcpCall, isSpillRead, overflowRawChars, savedOutputPath } from '../../e2e/usage-kiro';

const APP = join(REPO_ROOT, 'apps', 'angular-demo');

interface Payload {
  type?: string;
  toolCallId?: string;
  toolName?: string;
  args?: Record<string, unknown>;
  content?: unknown;
  promptTurnSummaries?: { unit?: string; usage?: number }[];
  requestIds?: string[];
}

const text = (c: unknown): string => (typeof c === 'string' ? c : c == null ? '' : JSON.stringify(c));
const k = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));
const one = (s: string, max: number): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

function label(p: Payload): string {
  const a = p.args ?? {};
  if (typeof a.tool_id === 'string') return `MCP ${a.tool_id.replace(/^tool::/, '').replace('::', '/')}`;
  if (p.toolName === 'load_resource') return `load ${String(a.id ?? '').replace(/^tool::/, '')}`;
  if (typeof a.command === 'string') return `shell: ${a.command}`;
  if (typeof a.path === 'string') return `${p.toolName} ${a.path}`;
  return p.toolName ?? '?';
}

function inspect(dir: string, id: string, model: string): number {
  const payloads: Payload[] = [];
  for (const line of readFileSync(join(dir, 'messages.jsonl'), 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { payloads.push((JSON.parse(line) as { payload?: Payload }).payload ?? {}); } catch { /* skip */ }
  }
  const results = new Map<string, string>();
  for (const p of payloads) if (p.type === 'tool_result' && p.toolCallId) results.set(p.toolCallId, text(p.content));

  let credits = 0, requests = 0, turn = 0;
  console.log(`\nSession ${id}  (model: ${model || '?'})`);
  console.log('\n  Credits per turn');
  for (const p of payloads) {
    if (p.type !== 'usage_summary') continue;
    for (const s of p.promptTurnSummaries ?? []) {
      if (s.unit !== 'credit' || typeof s.usage !== 'number') continue;
      turn += 1;
      credits += s.usage;
      console.log(`    turn ${turn}: ${s.usage.toFixed(3)} credits`);
    }
    requests += p.requestIds?.length ?? 0;
  }

  console.log('\n  Tool calls (size = characters the agent received)');
  const cut: { name: string; raw: number; saved?: string }[] = [];
  let n = 0;
  for (const p of payloads) {
    if (p.type !== 'tool_call' || !p.toolCallId || !p.toolName) continue;
    n += 1;
    const res = results.get(p.toolCallId) ?? '';
    const raw = overflowRawChars(res);
    let flag = '';
    if (isMcpCall(p.toolName, p.args) && raw !== undefined) {
      flag = `  ✂ cut: server sent ${k(raw)}`;
      cut.push({ name: label(p), raw, saved: savedOutputPath(res) });
    } else if (isSpillRead(JSON.stringify(p.args ?? {}))) {
      flag = '  ↺ reads a saved full MCP output';
    }
    console.log(`    ${String(n).padStart(2)}. ${one(label(p), 70).padEnd(70)} ${k(res.length).padStart(6)}${flag}`);
  }

  for (const c of cut) {
    console.log(`\n  Largest fields of ${c.name} (full response, ${k(c.raw)} chars)`);
    if (!c.saved || !existsSync(c.saved)) { console.log('    (saved copy not found)'); continue; }
    let parsed: unknown;
    try { parsed = JSON.parse(readFileSync(c.saved, 'utf8')); } catch { console.log('    (saved copy is not JSON)'); continue; }
    for (const f of fieldTree(fieldSizes(parsed, 2))) {
      const name = f.depth === 0 ? f.name : `  ${f.name}`;
      console.log(`    ${name.padEnd(36)} ${k(f.chars).padStart(6)}  ${Math.round((f.chars / c.raw) * 100)}%`);
    }
    console.log('    Indented names are inside the field above them. A name in DROP_FIELDS (round 3) matches at every depth:');
    console.log('    dropping `comment` removes every field called comment, dropping a parent removes everything inside it.');
  }

  console.log(`\n  Total: ${credits.toFixed(2)} credits · ${requests} model requests · ${n} tool calls · ${cut.length} MCP results cut at 30K`);
  return credits;
}

// The runner records when the last measured run started; every session since then belongs to it
// (the main session plus any sub-agent sessions). Without that record, show the latest session.
const marker = join(REPO_ROOT, '.workshop', 'kiro-last-run.json');
let since: number | undefined;
try { since = (JSON.parse(readFileSync(marker, 'utf8')) as { runStart?: number }).runStart; } catch { /* no measured run yet */ }

const all = findKiroSessions(APP, 0);
if (all.length === 0) {
  console.log('No Kiro session found for apps/angular-demo yet. Run one first: npm run kiro:run');
  process.exit(0);
}
// --session <id>: inspect one given session (e.g. a classmate's run on the facilitator's screen).
const wanted = process.argv.includes('--session') ? process.argv[process.argv.indexOf('--session') + 1] : undefined;
if (wanted) {
  const s = all.find((x) => x.id === wanted || x.id === `sess_${wanted}` || x.id.startsWith(wanted));
  if (!s) { console.log(`No session "${wanted}" for apps/angular-demo.`); process.exit(1); }
  inspect(s.dir, s.id, s.model);
  process.exit(0);
}
if (since === undefined) {
  console.log('\nNo measured run yet. Start one with `npm run kiro:run` (CLI) or `npm run kiro:run:ide` (IDE), then inspect it here.');
  console.log('To look at any chat in apps/angular-demo, use: npm run kiro:inspect -- --session <id>');
  process.exit(0);
}
const picked = all.filter((s) => Date.parse(s.createdAt) >= since);
if (picked.length === 0) {
  console.log(`\nNo Kiro chat found since the last run started (${new Date(since).toLocaleString()}). Run it again: npm run kiro:run or npm run kiro:run:ide.`);
  console.log('To look at any chat in apps/angular-demo, use: npm run kiro:inspect -- --session <id>');
  process.exit(0);
}
console.log(`\nLast measured run, started ${new Date(since).toLocaleString()}.`);
let total = 0;
for (const s of picked) total += inspect(s.dir, s.id, s.model);
if (picked.length > 1) console.log(`\nWhole run (${picked.length} sessions, incl. sub-agents): ${total.toFixed(2)} credits`);
