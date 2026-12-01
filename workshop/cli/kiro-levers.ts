/**
 * Kiro workshop levers. Each one can be combined with the others (the run is labelled with every
 * active lever), and each `reset` undoes only its own changes.
 *
 *   npm run agents:template      # round 2: replace AGENTS.md with the 4-section template to fill in
 *   npm run steering:solution    # round 2+: tiny AGENTS.md + catalog rules in a fileMatch steering file
 *   npm run steering:reset
 *   npm run tools:solution       # round 4: switch off the MCP servers/tools the task never needs
 *   npm run tools:reset
 *   npm run subagent:solution    # round 6: delegate ticket reading to a sub-agent on a cheap model
 *   npm run subagent:reset
 *   npm run kiro:models          # round 5: models and their credit multipliers
 *   npm run kiro:toolsearch -- off|on|status   # facilitator demo (changes YOUR global Kiro setting)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, die } from './_lib';
import { cp, gitCheckout } from './proxy';

const APP = 'apps/angular-demo';
const MCP_JSON = `${APP}/.kiro/settings/mcp.json`;
const abs = (rel: string): string => join(REPO_ROOT, rel);
const remove = (rel: string): void => { if (existsSync(abs(rel))) rmSync(abs(rel), { recursive: true, force: true }); };

type McpServers = Record<string, { url?: string; disabled?: boolean; disabledTools?: string[] }>;
interface ToolSurface { disabled: string[]; disabledTools: Record<string, string[]> }

function readMcp(): { mcpServers: McpServers } {
  return JSON.parse(readFileSync(abs(MCP_JSON), 'utf8')) as { mcpServers: McpServers };
}
function writeMcp(cfg: { mcpServers: McpServers }): void {
  writeFileSync(abs(MCP_JSON), JSON.stringify(cfg, null, 2) + '\n');
}
function surface(): ToolSurface {
  return JSON.parse(readFileSync(abs('workshop/kiro/tool-surface.json'), 'utf8')) as ToolSurface;
}

const COMMANDS: Record<string, () => void> = {
  'agents:template'() {
    cp('workshop/kiro/AGENTS.template.md', `${APP}/AGENTS.md`);
    console.log(`✅ ${APP}/AGENTS.md replaced with the template. Fill in its 4 sections, then: npm run kiro:run`);
    console.log('   Reference answer: npm run agents:solution · back to the bloated baseline: npm run agents:reset');
  },

  'steering:solution'() {
    cp('workshop/kiro/steering/AGENTS.minimal.md', `${APP}/AGENTS.md`);
    cp('workshop/kiro/steering/catalog.md', `${APP}/.kiro/steering/catalog.md`);
    console.log('✅ AGENTS.md cut to 5 lines; catalog rules moved to .kiro/steering/catalog.md (loaded only for src/app/catalog/**). Now: npm run kiro:run');
  },
  'steering:reset'() {
    remove(`${APP}/.kiro/steering/catalog.md`);
    gitCheckout(`${APP}/AGENTS.md`);
    console.log('✅ Steering file removed, AGENTS.md back to the committed version.');
  },

  'tools:solution'() {
    const cfg = readMcp();
    const s = surface();
    for (const [name, server] of Object.entries(cfg.mcpServers)) {
      if (s.disabled.includes(name)) server.disabled = true;
      const tools = s.disabledTools[name];
      if (tools?.length) server.disabledTools = [...new Set([...(server.disabledTools ?? []), ...tools])];
    }
    writeMcp(cfg);
    console.log(`✅ Tool surface reduced in ${MCP_JSON}: off → ${s.disabled.join(', ')}; tools off → ${Object.values(s.disabledTools).flat().join(', ')}. Now: npm run kiro:run`);
  },
  'tools:reset'() {
    const cfg = readMcp();
    const s = surface();
    for (const [name, server] of Object.entries(cfg.mcpServers)) {
      if (s.disabled.includes(name)) delete server.disabled;
      delete server.disabledTools;
    }
    writeMcp(cfg);
    console.log(`✅ All workshop MCP servers and tools back on in ${MCP_JSON}.`);
  },

  'subagent:solution'() {
    cp('workshop/kiro/agents/ticket-reader.md', `${APP}/.kiro/agents/ticket-reader.md`);
    cp('workshop/kiro/steering/delegate-ticket-reading.md', `${APP}/.kiro/steering/delegate-ticket-reading.md`);
    console.log('✅ Sub-agent .kiro/agents/ticket-reader.md (claude-haiku-5.5) + steering rule to delegate ticket reading. Now: npm run kiro:run');
    console.log('   The sub-agent runs inside the same Kiro session, so kiro:run still reports one total.');
  },
  'subagent:reset'() {
    remove(`${APP}/.kiro/agents/ticket-reader.md`);
    remove(`${APP}/.kiro/steering/delegate-ticket-reading.md`);
    console.log('✅ Sub-agent and delegation rule removed.');
  },

  'kiro:models'() {
    type Model = { model_id: string; rate_multiplier?: number };
    let models: Model[] = [];
    try {
      const out: unknown = JSON.parse(execFileSync('kiro-cli', ['chat', '--list-models', '--format', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
      // Depending on the version the list is the top-level value or under "models".
      models = (Array.isArray(out) ? out : ((out as { models?: Model[] }).models ?? [])) as Model[];
    } catch {
      die('could not list models: is kiro-cli installed and signed in?');
    }
    console.log('Model                      credits × (vs Auto)\n');
    for (const m of [...models].sort((a, b) => (a.rate_multiplier ?? 0) - (b.rate_multiplier ?? 0))) {
      console.log(`  ${m.model_id.padEnd(26)} ${(m.rate_multiplier ?? NaN).toFixed(2)}`);
    }
    console.log('\nRun with a model:  npm run kiro:run -- --model <id>        (effort: --effort low|medium|high)');
    console.log('Some models are not available on the Free plan; a multiplier says nothing about whether the gate passes.');
  },

  'kiro:toolsearch'() {
    const arg = process.argv[3] ?? 'status';
    const get = (): string => {
      try { return execFileSync('kiro-cli', ['settings', 'toolSearch.enabled'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || '(default: on)'; }
      catch { return '(default: on)'; }
    };
    if (arg === 'status') { console.log(`toolSearch.enabled = ${get()}`); return; }
    if (arg !== 'on' && arg !== 'off') die('usage: npm run kiro:toolsearch -- off|on|status');
    execFileSync('kiro-cli', ['settings', 'toolSearch.enabled', arg === 'on' ? 'true' : 'false'], { stdio: 'inherit' });
    console.log(`✅ toolSearch.enabled = ${get()} — this is your GLOBAL Kiro setting. Turn it back on after the demo: npm run kiro:toolsearch -- on`);
  },
};

const cmd = process.argv[2] ?? '';
const run = COMMANDS[cmd];
if (!run) die(`usage: kiro-levers.ts <${Object.keys(COMMANDS).join('|')}>`);
else run();
