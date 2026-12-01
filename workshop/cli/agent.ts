/**
 * The workshop targets Kiro only. This module keeps the small API the other commands use
 * (`resolveAgent`, `AGENTS`, `setAgent`) and holds the Kiro MCP/proxy paths.
 */
import { execFileSync } from 'node:child_process';

export const AGENT_NAMES = ['kiro'] as const;
export type AgentName = (typeof AGENT_NAMES)[number];

const APP = 'apps/angular-demo';

/**
 * Kiro MCP/proxy config. Paths are REPO_ROOT-relative. `directSrc: null` means the direct (bloated)
 * baseline lives in a git-tracked file and is restored with `git checkout`.
 */
export const AGENTS = {
  kiro: {
    proxy: {
      mcpDest: `${APP}/.kiro/settings/mcp.json`,
      proxySrc: 'workshop/proxy/kiro.proxy.mcp.json',
      directSrc: null,
      indexSrc: 'workshop/proxy/index.ts',
    },
  },
} as const;

/** Accepts "kiro" only (kept so `npm run setup -- kiro` and `npm run task -- kiro` still work). */
export function parseAgentArg(token: string | undefined): AgentName | undefined {
  return token?.trim().toLowerCase() === 'kiro' ? 'kiro' : undefined;
}

export function setAgent(_name: AgentName): void { /* Kiro is the only agent: nothing to persist */ }

export function resolveAgent(): AgentName {
  return 'kiro';
}

/** True when `kiro-cli` is installed (the IDE needs no binary). */
export function kiroCliInstalled(): boolean {
  try { execFileSync('kiro-cli', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; }
}
