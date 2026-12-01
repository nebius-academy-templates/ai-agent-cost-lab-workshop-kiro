/**
 * restore: put the workshop files back exactly as they were at the start of the workshop.
 *
 *   npm run restore            # asks for confirmation first
 *   npm run restore -- --yes   # no question
 *
 * The reference is the git tag `workshop-start` (set once on the first commit of the published
 * repository). Without that tag, the first commit of the repository is used. Everything you changed in
 * apps/angular-demo, servers/proxy and workshop/ is replaced, and files you added there (steering files,
 * agents, workflow task files) are removed. Your measured runs are moved to
 * .measurements/backup-<date>/ so that `kiro:summary` and `kiro:inspect` start from nothing again.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { REPO_ROOT, die } from './_lib';

const git = (args: string[], show = false): string =>
  (execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: show ? 'inherit' : ['ignore', 'pipe', 'ignore'] }) ?? '').trim();

function reference(): { ref: string; label: string } {
  try { git(['rev-parse', '--verify', '--quiet', 'workshop-start^{commit}']); return { ref: 'workshop-start', label: 'tag workshop-start' }; } catch { /* no tag */ }
  try {
    const first = git(['rev-list', '--max-parents=0', 'HEAD']).split('\n')[0] ?? '';
    if (first) return { ref: first, label: `first commit ${first.slice(0, 7)} (no tag workshop-start)` };
  } catch { /* not a git repository */ }
  return die('this folder is not a git repository: clone the repository with Git instead of downloading a ZIP');
}

const PATHS = ['apps/angular-demo', 'servers/proxy/src', 'workshop'];
const CLEAN = ['apps/angular-demo/src', 'apps/angular-demo/.kiro', 'apps/angular-demo/.agents', 'servers/proxy/src', 'workshop'];

async function confirm(question: string): Promise<boolean> {
  if (process.argv.includes('--yes')) return true;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (a) => { rl.close(); resolve(/^y/i.test(a.trim())); }));
}

const { ref, label } = reference();
console.log(`Restore ${PATHS.join(', ')} to the ${label}.`);
console.log('Your changes there are lost. Your measured runs are moved to .measurements/backup-<date>/, so the history starts empty.');
if (!(await confirm('Continue? [y/N] '))) { console.log('Nothing changed.'); process.exit(0); }

git(['checkout', ref, '--', ...PATHS], true);
git(['clean', '-fdq', '--', ...CLEAN], true);

// The measured runs (kiro:summary) and the state of the last run (kiro:inspect) start from nothing again.
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const measurements = join(REPO_ROOT, '.measurements');
const workshop = join(REPO_ROOT, '.workshop');
const toMove: [string, string][] = [];
if (existsSync(join(measurements, 'metrics.jsonl'))) toMove.push([join(measurements, 'metrics.jsonl'), 'metrics.jsonl']);
if (existsSync(workshop)) for (const f of readdirSync(workshop)) toMove.push([join(workshop, f), join('workshop', f)]);
if (toMove.length) {
  const backup = join(measurements, `backup-${stamp}`);
  for (const [from, name] of toMove) {
    const to = join(backup, name);
    mkdirSync(join(to, '..'), { recursive: true });
    renameSync(from, to);
  }
  console.log(`Measured runs and run files moved to ${backup}`);
}
console.log('\n✅ Restored. If the proxy was running with your changes: npm run proxy:rebuild');
