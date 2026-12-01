/**
 * setup: one-time workshop bootstrap. Starts the mock backend and the 5 MCP servers.
 * It changes nothing outside this repository.
 *
 *   npm run setup -- kiro
 */
import { execFileSync } from 'node:child_process';
import { REPO_ROOT } from './_lib';

execFileSync('docker', ['compose', 'up', '-d', '--wait'], { cwd: REPO_ROOT, stdio: 'inherit' });

console.log('\n\u2705 Workshop ready. Next: npm run task, then npm run workshop:doctor');
