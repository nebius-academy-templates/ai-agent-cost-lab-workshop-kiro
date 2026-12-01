/**
 * kiro:summary — your Kiro runs side by side (rounds 2–6 and the final challenge).
 *
 *   npm run kiro:summary            # your runs (git user name), oldest first
 *   npm run kiro:summary -- --all   # every user's runs recorded on this machine
 *
 * Reads .measurements/metrics.jsonl (written by every measured run). The change is measured against
 * the median of your baseline runs. The last line is the one to paste into Mentimeter: your cheapest
 * run that passed the quality gate.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './_lib';
import { USD_PER_CREDIT } from '../../e2e/usage-kiro';

interface Row {
  ts: string;
  metric: { agent: string; user: string; lever?: string; credits?: number; gatePassed: boolean; model?: string; effort?: string; requests?: number; mcpCalls?: number };
}

const file = join(process.env.MEASURE_DIR || join(REPO_ROOT, '.measurements'), 'metrics.jsonl');
if (!existsSync(file)) {
  console.log('No measured run yet. Start with: npm run kiro:run');
  process.exit(0);
}

let me = 'unknown';
try { me = execFileSync('git', ['config', 'user.name'], { encoding: 'utf8' }).trim() || 'unknown'; } catch { /* no git user */ }
const everyone = process.argv.includes('--all');

const rows: Row[] = [];
for (const line of readFileSync(file, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  try {
    const r = JSON.parse(line) as Row;
    if (r.metric.agent === 'kiro' && typeof r.metric.credits === 'number' && (everyone || r.metric.user === me)) rows.push(r);
  } catch { /* skip */ }
}
if (rows.length === 0) {
  console.log(`No Kiro run recorded for ${everyone ? 'anyone' : `"${me}"`} yet. Start with: npm run kiro:run`);
  process.exit(0);
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const baselines = rows.filter((r) => r.metric.lever === 'baseline').map((r) => r.metric.credits!);
const base = baselines.length > 0 ? median(baselines) : undefined;

console.log(`\nKiro runs — ${everyone ? 'all users' : me}${base !== undefined ? ` · baseline median ${base.toFixed(2)} credits (${baselines.length} run${baselines.length > 1 ? 's' : ''})` : ' · no baseline run yet'}\n`);
console.log(`  ${'when'.padEnd(11)} ${'levers'.padEnd(26)} ${'model'.padEnd(18)} ${'effort'.padEnd(8)} ${'credits'.padStart(7)} ${'vs base'.padStart(8)}  gate`);
for (const r of rows) {
  const m = r.metric;
  const vs = base !== undefined && m.lever !== 'baseline' ? `${Math.round((m.credits! / base - 1) * 100)}%` : '';
  console.log(`  ${`${r.ts.slice(5, 10)} ${r.ts.slice(11, 16)}`.padEnd(11)} ${(m.lever ?? '?').slice(0, 26).padEnd(26)} ${(m.model || '?').slice(0, 18).padEnd(18)} ${(m.effort ?? 'default').padEnd(8)} ${m.credits!.toFixed(2).padStart(7)} ${vs.padStart(8)}  ${m.gatePassed ? 'PASS' : 'FAIL'}`);
}

const passing = rows.filter((r) => r.metric.gatePassed);
if (passing.length === 0) {
  console.log('\nNo run has passed the quality gate yet.');
  process.exit(0);
}
const best = passing.reduce((a, b) => (b.metric.credits! < a.metric.credits! ? b : a));
const bm = best.metric;
console.log(`\nCheapest passing run: ${bm.credits!.toFixed(2)} credits (~$${(bm.credits! * USD_PER_CREDIT).toFixed(3)})`);
console.log(`Mentimeter → ${bm.credits!.toFixed(2)} | ${bm.lever} | ${bm.model || '?'} | effort ${bm.effort ?? 'default'}`);
