/**
 * workshop:doctor — preflight check for the Kiro workshop.
 *
 * Verifies the toolchain, the product, the scenario and quality gate, the Docker services, the Kiro
 * MCP config and TASK.md. Exit code 0 unless a check is `fail`.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { SCENARIOS } from '../cli/scenarios';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP_DIR = resolve(REPO_ROOT, 'apps', 'angular-demo');

type CheckStatus = 'ok' | 'warn' | 'fail' | 'skip';
interface CheckResult { readonly name: string; readonly status: CheckStatus; readonly detail: string; }
type Check = () => CheckResult;

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
}
function present(...rel: string[]): boolean {
  return rel.every((p) => existsSync(resolve(REPO_ROOT, p)));
}
function presentApp(...rel: string[]): boolean {
  return rel.every((p) => existsSync(resolve(APP_DIR, p)));
}

const checks: readonly Check[] = [
  function nodeVersion(): CheckResult {
    const v = process.versions.node;
    const [major = 0, minor = 0] = v.split('.').map(Number);
    return major > 20 || (major === 20 && minor >= 11)
      ? { name: 'node version', status: 'ok', detail: `v${v} (>= 20.11)` }
      : { name: 'node version', status: 'fail', detail: `v${v} < required v20.11` };
  },
  function gitRepo(): CheckResult {
    try { git(['rev-parse', '--is-inside-work-tree']); return { name: 'git repository', status: 'ok', detail: `branch ${git(['branch', '--show-current']) || '(detached)'}` }; }
    catch { return { name: 'git repository', status: 'fail', detail: 'not a git repository (the runner needs git to reset the code)' }; }
  },
  function product(): CheckResult {
    return presentApp('package.json', 'src/main.ts', 'angular.json')
      ? { name: 'angular product', status: 'ok', detail: 'apps/angular-demo runnable' }
      : { name: 'angular product', status: 'fail', detail: 'apps/angular-demo incomplete' };
  },
  function scenarioAssets(): CheckResult {
    const scenarios = Object.values(SCENARIOS);
    const missing = scenarios.flatMap((s) =>
      [s.baselineDir, s.taskFile, s.referenceJestConfig].filter((p) => !existsSync(p)),
    );
    return missing.length === 0
      ? { name: 'scenario + quality gate', status: 'ok', detail: 'ticket, baseline and reference tests present' }
      : { name: 'scenario + quality gate', status: 'fail', detail: `missing ${missing.length} assets` };
  },
  function dockerRunning(): CheckResult {
    try {
      const out = execFileSync('docker', ['compose', 'ps', '--format', 'json'], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 10000 });
      const containers = out.trim().split('\n').filter(Boolean).length;
      return containers >= 6
        ? { name: 'docker containers', status: 'ok', detail: `${containers} running` }
        : { name: 'docker containers', status: 'fail', detail: `${containers} running, expected 7: run npm run setup:docker` };
    } catch {
      return { name: 'docker containers', status: 'fail', detail: 'Docker is not running: start Docker Desktop, then npm run setup:docker' };
    }
  },
  function kiroMcpConfig(): CheckResult {
    return presentApp('.kiro/settings/mcp.json')
      ? { name: 'Kiro MCP config', status: 'ok', detail: 'apps/angular-demo/.kiro/settings/mcp.json present' }
      : { name: 'Kiro MCP config', status: 'fail', detail: 'missing apps/angular-demo/.kiro/settings/mcp.json' };
  },
  function agentsFile(): CheckResult {
    return presentApp('AGENTS.md')
      ? { name: 'AGENTS.md (app)', status: 'ok', detail: 'present' }
      : { name: 'AGENTS.md (app)', status: 'fail', detail: 'missing apps/angular-demo/AGENTS.md' };
  },
  function activeTask(): CheckResult {
    return presentApp('TASK.md')
      ? { name: 'active task', status: 'ok', detail: 'TASK.md present' }
      : { name: 'active task', status: 'warn', detail: 'no TASK.md: npm run task (the runner also copies it)' };
  },
  function kiroCli(): CheckResult {
    try {
      const v = execFileSync('kiro-cli', ['--version'], { encoding: 'utf8', timeout: 10000 }).trim();
      return { name: 'kiro-cli', status: 'ok', detail: v };
    } catch {
      return present('workshop/facilitator/PROMPT.md')
        ? { name: 'kiro-cli', status: 'warn', detail: 'not found: fine if you only use Kiro IDE (npm run kiro:run:ide)' }
        : { name: 'kiro-cli', status: 'fail', detail: 'not found' };
    }
  },
];

const GLYPH: Record<CheckStatus, string> = { ok: '✓', warn: '!', fail: '✗', skip: '–' };

function main(): void {
  const results = checks.map((check) => check());
  const width = Math.max(...results.map((r) => r.name.length));
  process.stdout.write('workshop:doctor\n');
  for (const r of results) process.stdout.write(`  ${GLYPH[r.status]} ${r.name.padEnd(width)}  ${r.detail}\n`);
  const failed = results.filter((r) => r.status === 'fail');
  const warned = results.filter((r) => r.status === 'warn');
  process.stdout.write(`\n${failed.length === 0 ? 'PASS' : 'FAIL'}: ${results.length} checks, ${failed.length} failed, ${warned.length} warning(s)\n`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main();
