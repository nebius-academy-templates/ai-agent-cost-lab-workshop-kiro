# Kiro workshop — participant steps

Every run: `npm run kiro:run`. It takes about a minute, grades the fix, and prints the credits.
`npm run kiro:summary` shows all your runs. Post the numbers the facilitator asks for in Mentimeter.

Using Kiro IDE? Open `apps/angular-demo` as the workspace and run `npm run kiro:run:ide` instead of
`npm run kiro:run`. It prints the prompt; paste it into a **new chat** in the IDE, wait for the agent to
finish, then press Enter in the terminal. Pick the model in the IDE selector (round 5).

Keep Kiro Workflows switched off. If something goes wrong, `npm run restore` puts the workshop files back
as they were at the start.

If a round runs late, use its reference answer (`…:solution`) and move on.

## Round 1 — Where do the credits go? (12 min)

1. `npm run kiro:run`
2. `npm run kiro:inspect`
3. Answer in Mentimeter: how many credits, how many MCP calls, and which field of the Jira ticket
   is the largest.
4. Look at what happened after a response was cut at 30,000 characters. What did the agent do next?

## Round 2 — Instructions (15 min)

1. `npm run agents:template` replaces `apps/angular-demo/AGENTS.md` with a 4-section template.
2. Fill in the sections using what you saw in round 1. Keep it short.
3. `npm run kiro:run`, then compare with your baseline in `npm run kiro:summary`.
4. Going further: move the catalog-only rules into `apps/angular-demo/.kiro/steering/catalog.md` with
   `inclusion: fileMatch` so they load only when the agent opens catalog files
   (reference: `npm run steering:solution`).

Reference: `npm run agents:solution`. Back to the start: `npm run agents:reset`.

## Round 3 — Filter in the proxy (15 min)

1. `npm run proxy:setup` points Kiro at the proxy.
2. In `servers/proxy/src/index.ts`, add field names to `DROP_FIELDS` (round 1 told you which ones are
   big). A name ending in `*` matches a prefix, e.g. `"customfield_*"`.
3. `npm run proxy:rebuild`, then `npm run kiro:run`.
4. If the quality gate fails, you removed something the fix needs.

Reference: `npm run proxy:solution`. Your `DROP_FIELDS` is lost on `npm run proxy:reset`.

## Round 4 — Fewer tools (10 min)

1. Which servers and tools does this task really need? Look at `npm run kiro:inspect` again.
2. In `apps/angular-demo/.kiro/settings/mcp.json`, add `"disabled": true` to a server, or
   `"disabledTools": ["tool_name", …]` to keep the server but hide some of its tools.
3. `npm run kiro:run`.

Reference: `npm run tools:solution`. Back to the start: `npm run tools:reset`.

## Round 5 — Model and effort (10 min)

1. `npm run kiro:models` lists the models and their credit multipliers.
2. Pick one setting and run it, e.g. `npm run kiro:run -- --model claude-haiku-5.5` or
   `npm run kiro:run -- --effort low`.
3. Post the credits and whether the gate passed.

## Round 6 — Challenge: the cheapest run that passes (13 min)

Combine any levers you like and run 2–3 times. `npm run kiro:summary` prints your cheapest passing
run on its last line: paste it into Mentimeter.

Advanced: `npm run subagent:solution` delegates reading the ticket to a sub-agent on a cheap model
(`apps/angular-demo/.kiro/agents/ticket-reader.md`). Undo with `npm run subagent:reset`.

When combining with the proxy, run `npm run tools:solution` after `proxy:setup`: the proxy commands
rewrite `mcp.json`.
