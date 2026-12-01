# Kiro in the cost lab

> **As of:** November 2026. Kiro CLI 3.6, agent engine V3, and Kiro IDE.

## What Kiro reports

Kiro bills in **credits** and exposes **no token counts**: not in the headless stream, the session
store (`~/.kiro/sessions/`), the debug log or the OpenTelemetry metrics. The `contextUsage` figures in
the stream are a snapshot of the context window, not usage.

`e2e/usage-kiro.ts` reads, per run, from the session store:

| Field | Meaning |
|---|---|
| `credits` | Credits billed for the run (sum of `usage_summary` records) |
| `totalCost` | `credits x $0.02`, the price of a plan credit on every plan. Add-on credits cost $0.04 |
| `requests`, `toolCalls` | Model requests and tool calls |
| `mcpCalls` | MCP tool calls |
| `mcpRawChars` | Characters the MCP servers returned |
| `mcpChars` | Characters of MCP results that reached the model (see the limit below) |
| `mcpOverflows`, `mcpSpillReads`, `mcpSpillChars` | Results cut by the limit, and the reads of the saved full outputs |

The dollar figure is a subscription price. It cannot be compared with API token prices.

## Built-in limit on tool output

Kiro replaces any tool result over **30,000 characters** with a preview: the first and last 500
characters, plus a note that the full output was saved under the session's `tool-outputs/` folder, which
the agent can read with shell commands. Example: `jira_get_issue` for JIRA-0321 returns 37,040
characters, and the model receives 1,766. The limit is not in the Kiro docs and no setting changes it.
The mocks return 25,000 to 37,000 characters, so some responses are cut and others are not.

## Levers

| Lever | In Kiro |
|---|---|
| Instructions | Kiro reads `AGENTS.md` and the files in `.kiro/steering/` (`inclusion: always`, `fileMatch`) |
| Proxy | `proxy:setup` points `apps/angular-demo/.kiro/settings/mcp.json` at `localhost:9100`. This is the only way to shrink an MCP result: a `PostToolUse` hook cannot replace it (JSON output and exit code 2 were both tested) |
| Tool surface | `disabled` and `disabledTools` in `mcp.json`. Tool Search is on by default in V3: tool definitions load on demand (`load_resource`, then `tool_call`) |
| Model and effort | `--model` and `--effort` in the CLI, the model selector in the IDE |
| Sub-agent | `.kiro/agents/ticket-reader.md` on a cheaper model plus a steering rule that delegates ticket reading |

## Kiro Workflows (the pipeline feature)

With Workflows switched on in the Kiro settings, an agent may call `run_workflow` and hand the task to a
plan, implement and review loop. On a first IDE run (GPT 5.6 Terra, Workflows on) this produced 6 sessions,
80 requests and **21.73 credits**, against 1.3 to 1.8 credits for a normal run, and the workflow made two
git commits. The runner now:

- counts every session of the workspace since the start of the run, so the whole workflow is in the credits
  (the parent session ends before the step sessions start, so nothing is counted twice);
- labels the run `workflow` and warns, so it stays out of the baseline median of `kiro:summary`;
- undoes git commits made during a run (`git reset --soft` to the commit the run started from) and
  removes `apps/angular-demo/.agents/`, where workflows leave `review.json` and other task files.

For the workshop, keep Workflows off.

## Kiro IDE

The IDE writes its chats to the same store as the CLI (`~/.kiro/sessions/<bucket>/sess_<id>/`), with the
same `messages.jsonl` events, so `usage-kiro.ts` reads them unchanged. A chat belongs to the folder the
IDE has open: it must be `apps/angular-demo`.

`npm run kiro:run:ide` resets the code, prints the prompt, waits for Enter, then takes every chat created
in `apps/angular-demo` since the run started, grades the fix, records the run and resets. If no chat was
created since the start, it records nothing and says whether an older chat was reused. Model and effort
come from the IDE.

Observed on a baseline run in the IDE (Auto): 1.64 credits, 11 requests, 2 MCP calls (71,769 characters
sent, 3,554 reached the model, 3 read-backs), gate passed. The 30,000-character limit and Tool Search
behave as in the CLI.

## Workshop commands

`npm run kiro:run` (CLI, headless) and `npm run kiro:run:ide` (IDE) are the measuring commands. They
grade the fix and label the run with every lever that is active (`baseline`, `hygiene`, `steering`,
`proxy`, `tools`, `subagent`, joined with `+`). CLI options: `-- --model <id>`, `-- --effort <level>`.

| Round | Participant commands | Reference / reset |
|---|---|---|
| 1. Where do the credits go | `kiro:run`, then `kiro:inspect` (credits per turn, every tool call and its size, MCP results cut at 30K and their largest fields) | `kiro:inspect -- --session <id>` for a given session |
| 2. Instructions | `agents:template` (4 sections to fill), `kiro:run` | `agents:solution`, `steering:solution` (5-line `AGENTS.md` + `fileMatch` steering for `src/app/catalog/**`) · `agents:reset`, `steering:reset` |
| 3. Proxy | `proxy:setup`, fill `DROP_FIELDS` in `servers/proxy/src/index.ts`, `proxy:rebuild`, `kiro:run` | `proxy:solution` · `proxy:reset` |
| 4. Tool surface | edit `disabled` / `disabledTools` in `apps/angular-demo/.kiro/settings/mcp.json`, `kiro:run` | `tools:solution` (policy in `workshop/kiro/tool-surface.json`) · `tools:reset` |
| 5. Model and effort | `kiro:models`, then `kiro:run -- --model <id> --effort <level>` | |
| 6. Challenge | combine levers, `kiro:run` 2 or 3 times, `kiro:summary` | `subagent:solution` (ticket-reader on `claude-haiku-5.5`) · `subagent:reset` |

Order matters in two places:

- `proxy:setup`, `proxy:solution` and `proxy:reset` rewrite `.kiro/settings/mcp.json`, so apply
  `tools:solution` **after** them when combining.
- `proxy:reset` restores `servers/proxy/src` from git: it discards your `DROP_FIELDS`. Save the list first.

`npm run restore` puts the workshop files back as they were at the start (tag `workshop-start`).

`kiro:summary` reads `.measurements/metrics.jsonl` for the current git user and compares each run with
the median of that user's baseline runs.
