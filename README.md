# AI Agent Cost Lab, Kiro edition

Hands-on workshop (90 minutes): fix one ticket with Kiro (CLI or IDE), measure the credits it costs, then pull
one cost lever per round and measure again.

The task is the same for everyone: ticket `JIRA-0321` (catalog pagination, filters and cache) in a small
Angular app. The ticket and its linked resources come from five mock MCP servers (Jira, Confluence,
Sentry, TestRail, GitHub). A quality gate (tests, typecheck, lint) grades every run. A cheaper run
only counts if it passes.

## Prerequisites

- Node.js 20.11 or later, npm, Git
- Docker Desktop, running Linux containers
- Kiro CLI, signed in (`kiro-cli login`), or Kiro IDE (see "Working in Kiro IDE")

Switch Kiro **Workflows off** (Kiro settings, Workflows). With Workflows on, the agent can hand the task to a
multi-agent pipeline that costs several times more and breaks the comparison between runs.

Use Terminal on macOS or PowerShell on Windows; the npm commands below are the same on both.
For CLI mode, check that `kiro-cli --version` works in that terminal. Bash is not required.

## Setup

Clone the repository with Git. Do not download a ZIP of it: the runner uses Git to reset the code
between runs.

```bash
git clone https://github.com/nebius-academy-templates/ai-agent-cost-lab-workshop-kiro.git
cd ai-agent-cost-lab-workshop-kiro
npm install
npm run setup             # starts the mock backend and the five MCP servers in Docker
npm run task              # copies TASK.md into apps/angular-demo
npm run workshop:doctor   # must show no failure
```

Plan for 10 to 20 credits per participant (10 to 15 runs at 0.3 to 2 credits each).

## Every run

```bash
npm run kiro:run          # about a minute: runs Kiro on the ticket, grades the fix, prints the credits
npm run kiro:summary      # all your runs, with the change against your baseline
```

`kiro:run` shows five steps: the prompt, the start of Kiro CLI, a live list of what Kiro does (tool calls and
messages, one line each, with the time since the start), the analysis of the credits, and the grading
with the quality gate. `kiro:run:ide` shows the same steps and waits for you in the IDE.

Kiro reports credits, not tokens. A credit costs $0.02 on a plan and $0.04 as an add-on.
How the credits are read is described in [docs/eng/kiro.md](docs/eng/kiro.md).

## Working in Kiro IDE

Kiro IDE and the CLI share the same agent and the same session store, so the credits of an IDE chat are
read the same way. Use `npm run kiro:run:ide` instead of `npm run kiro:run`. Run the npm commands from the repository root (the
folder with the top-level `package.json`), in a terminal outside the IDE or after `cd ../..` in the IDE
terminal, which opens in `apps/angular-demo`:

1. Open `apps/angular-demo` as the IDE workspace, not the repository root. The MCP settings,
   `AGENTS.md` and steering files of the workshop live in that folder.
2. Run `npm run kiro:run:ide`. It resets the catalog code, prints the prompt (and copies it to your
   clipboard), and waits.
3. In the IDE, open a **new chat** and paste the prompt. Let the agent finish the turn.
4. Back in the terminal, press Enter. The runner reads the chat's credits, grades the fix, records the
   run and resets the code. `kiro:summary` and `kiro:inspect` work as before.

A chat you reuse is not counted, and the runner says so. `--model` and `--effort` do not apply in IDE
mode: choose the model in the IDE selector (round 5). Saving `mcp.json` reloads the MCP servers without a
restart.

Checked in the IDE: the prompt, `AGENTS.md` loading, MCP calls and the 30,000-character limit give the
same behavior as the CLI (one baseline run: 1.64 credits, gate passed).

## Rounds

Step-by-step instructions: [workshop/instructions/kiro-workshop.md](workshop/instructions/kiro-workshop.md).

| Round | What you do | Reference answer | Undo |
|---|---|---|---|
| 1. Where do the credits go | `kiro:run`, then `kiro:inspect` | | |
| 2. Instructions | `agents:template`, fill in the four sections | `agents:solution`, `steering:solution` | `agents:reset`, `steering:reset` |
| 3. Filter MCP output | `proxy:setup`, edit `DROP_FIELDS` in `servers/proxy/src/index.ts`, `proxy:rebuild` | `proxy:solution` | `proxy:reset` (erases your `DROP_FIELDS`) |
| 4. Fewer tools | edit `apps/angular-demo/.kiro/settings/mcp.json` | `tools:solution` | `tools:reset` |
| 5. Model and effort | `kiro:models`, then `kiro:run -- --model <id>` or `--effort <level>` | | |
| 6. Challenge | combine levers, `kiro:summary` | `subagent:solution` (advanced) | `subagent:reset` |

The proxy commands rewrite `mcp.json`. When you combine the proxy with a reduced tool surface, run
`npm run tools:solution` after `npm run proxy:setup`.

## Start over

`npm run restore` puts `apps/angular-demo`, `servers/proxy/src` and `workshop/` back exactly as they were at
the start of the workshop. It asks for confirmation and removes files you added (steering files, agents,
workflow task files). Your measured runs are not deleted: they are moved to `.measurements/backup-<date>/`,
so `kiro:summary` and `kiro:inspect` start from nothing again. The reference is the Git tag `workshop-start`.
If the tag is missing, the first commit of the repository is used. Afterwards run `npm run proxy:rebuild`
if the proxy was running with your changes.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `ERR_INVALID_ARG_TYPE` on `import.meta.dirname` | Node is older than 20.11. Upgrade Node. |
| `workshop:doctor` reports containers down | `npm run setup:docker` |
| A port is already in use | Stop the other container or service on that port, then `npm run setup:docker` |
| The run asks to delete files in `.workshop/` | Answer Y. Files left by an earlier run would let the agent cheat. |
| The gate fails after a proxy change | A dropped field was needed. Remove it from `DROP_FIELDS`, then `npm run proxy:rebuild`. |
| `DROP_FIELDS` is empty again | `proxy:reset` restored the source from git. Edit it again. |
| Tool settings lost after `proxy:setup` | Run `npm run tools:solution` again. |
| The runner says the agent made git commits | It undid them (the files stay until the reset). Add "do not commit" to your prompt if you write your own. |
| The run says it used a Workflow, or costs 5 to 15 times the baseline | Switch Workflows off in the Kiro settings and run again. The run is labelled `workflow` and left out of your baseline. |
| Everything is in a mess | `npm run restore` |
| A model is refused | It is not on your plan. Pick another one from `npm run kiro:models`. |

## Clean up

```bash
npm run cleanup
```
