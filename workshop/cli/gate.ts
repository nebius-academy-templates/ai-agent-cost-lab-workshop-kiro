/** The deterministic quality gate (spec §3), shared by scenario:verify. */
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { REPO_ROOT } from './_lib';
import type { ScenarioDef } from './scenarios';

export type CheckStatus = 'passed' | 'failed';

export interface QualityGate {
  passed: boolean;
  tests: CheckStatus;
  typecheck: CheckStatus;
  lint: CheckStatus;
}

export interface GateRun {
  gate: QualityGate;
  outputs: Record<string, string>;
}

const require = createRequire(import.meta.url);

function run(pkg: string, bin: string, cmdArgs: string[]): { status: CheckStatus; output: string } {
  // Run the installed JS entry point directly: npx.cmd needs a shell on Windows.
  const entry = resolve(dirname(require.resolve(`${pkg}/package.json`)), bin);
  const r = spawnSync(process.execPath, [entry, ...cmdArgs], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status === 0 ? 'passed' : 'failed', output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error?.message ?? ''}` };
}

/** Run mandatory tests + typecheck + lint; write traces/<scenario>.gate.json. */
export function runQualityGate(scenario: ScenarioDef): GateRun {
  const tests = run('jest', 'bin/jest.js', ['--config', scenario.referenceJestConfig]);
  const typecheck = run('typescript', 'bin/tsc', ['-p', scenario.tsconfig, '--noEmit']);
  const lint = run('eslint', 'bin/eslint.js', [scenario.lintTarget]);
  const gate: QualityGate = {
    passed: tests.status === 'passed' && typecheck.status === 'passed' && lint.status === 'passed',
    tests: tests.status,
    typecheck: typecheck.status,
    lint: lint.status,
  };
  mkdirSync(resolve(REPO_ROOT, '.workshop'), { recursive: true });
  writeFileSync(resolve(REPO_ROOT, '.workshop', `${scenario.name}.gate.json`), JSON.stringify(gate, null, 2) + '\n');
  return { gate, outputs: { tests: tests.output, typecheck: typecheck.output, lint: lint.output } };
}
