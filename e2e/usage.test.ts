/** Unit tests for the Kiro usage reader's pure building blocks.  npm run test:usage */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fieldSizes, fieldTree, isContinuedSession, isMcpCall, isSpillRead, kiroLeverLabel, overflowRawChars, savedOutputPath, summarizeMessages } from "./usage-kiro.js";

// Records shaped like kiro-cli 3.5.0 messages.jsonl.
const rec = (payload: Record<string, unknown>): string => JSON.stringify({ id: "x", timestamp: "2026-11-23T09:41:03Z", payload });

test("isMcpCall: Tool Search tool_call, direct @server/tool and mcp_ ids; built-ins are not MCP", () => {
  assert.equal(isMcpCall("tool_call", { tool_id: "tool::jira::jira_get_issue" }), true);
  assert.equal(isMcpCall("@jira/jira_get_issue"), true);
  assert.equal(isMcpCall("mcp_jira_jira_get_issue"), true);
  assert.equal(isMcpCall("read_file"), false);
  assert.equal(isMcpCall("load_resource", { tool_id: "tool::jira::jira_get_issue" }), false);
  assert.equal(isMcpCall("tool_call", { tool_id: "tool::read_file" }), false);
});

test("summarizeMessages: sums credits and requests, counts MCP calls and their result size", () => {
  const lines = [
    rec({ type: "tool_call", toolCallId: "a", toolName: "load_resource", args: { id: "tool::jira::jira_get_issue" } }),
    rec({ type: "tool_result", toolCallId: "a", content: "schema" }),
    rec({ type: "tool_call", toolCallId: "b", toolName: "tool_call", args: { tool_id: "tool::testrail::testrail_get_cases", arguments: { suiteId: "S-1" } } }),
    rec({ type: "tool_result", toolCallId: "b", content: "x".repeat(25000) }),
    rec({ type: "tool_call", toolCallId: "c", toolName: "read_file", args: { path: "TASK.md" } }),
    rec({ type: "tool_result", toolCallId: "c", content: "task" }),
    rec({ type: "usage_summary", promptTurnSummaries: [{ unit: "credit", usage: 1.25 }, { unit: "credit", usage: 0.5 }], requestIds: ["r1", "r2", "r3"] }),
    "not json",
    "",
  ];
  assert.deepEqual(summarizeMessages(lines), {
    credits: 1.75, requests: 3, toolCalls: 3, mcpCalls: 1,
    mcpChars: 25000, mcpRawChars: 25000, mcpOverflows: 0, mcpSpillReads: 0, mcpSpillChars: 0,
    cliCalls: 0, cliChars: 0, workflowCalls: 0,
  });
});

test("summarizeMessages: a result over Kiro's 30K limit counts its raw size and the read-back", () => {
  const preview = 'The output from "mcp_jira_jira_get_issue" (37,040 chars) exceeded the 30,000-char limit; here is a preview of the tool\'s result: …';
  const lines = [
    rec({ type: "tool_call", toolCallId: "b", toolName: "tool_call", args: { tool_id: "tool::jira::jira_get_issue", arguments: { issueKey: "JIRA-0321" } } }),
    rec({ type: "tool_result", toolCallId: "b", content: preview }),
    rec({ type: "tool_call", toolCallId: "d", toolName: "execute_bash", args: { command: "grep -n Done /s/tool-outputs/mcp_jira_jira_get_issue-x.txt | head -c 2000" } }),
    rec({ type: "tool_result", toolCallId: "d", content: "y".repeat(2000) }),
    rec({ type: "tool_call", toolCallId: "e", toolName: "execute_bash", args: { command: "node tools/acme.mjs jira get_issue issueKey=JIRA-0321 --fields key" } }),
    rec({ type: "tool_result", toolCallId: "e", content: "z".repeat(300) }),
  ];
  assert.deepEqual(summarizeMessages(lines), {
    credits: 0, requests: 0, toolCalls: 3, mcpCalls: 1,
    mcpChars: preview.length, mcpRawChars: 37040, mcpOverflows: 1, mcpSpillReads: 1, mcpSpillChars: 2000,
    cliCalls: 1, cliChars: 300, workflowCalls: 0,
  });
  assert.equal(overflowRawChars("plain result"), undefined);
  assert.equal(isSpillRead(JSON.stringify({ command: "cd /h/.kiro/sessions/x/sess_y/tool-outputs/; python3 -c \"open('mcp_jira_jira_get_issue-toolu_1.txt')\"" })), true);
  assert.equal(isSpillRead(JSON.stringify({ command: "cat TASK.md" })), false);
});

test("savedOutputPath: reads the saved-file path from Kiro's truncation preview", () => {
  const preview = "…here is a preview…\nThe full output was saved to a file under '/h/.kiro/sessions/b/sess_1/tool-outputs/mcp_jira_jira_get_issue-toolu_1.txt'. Inspect it…";
  assert.equal(savedOutputPath(preview), "/h/.kiro/sessions/b/sess_1/tool-outputs/mcp_jira_jira_get_issue-toolu_1.txt");
  assert.equal(savedOutputPath("plain result"), undefined);
});

test("fieldSizes: sizes two levels deep, largest first", () => {
  const sizes = fieldSizes({ key: "J-1", fields: { summary: "s", changelog: "x".repeat(500) } }, 2);
  assert.equal(sizes[0]?.path, "fields");
  assert.equal(sizes[1]?.path, "fields.changelog");
  assert.ok(sizes.some((s) => s.path === "key" && s.chars === 5));
});

test("kiroLeverLabel: baseline when nothing is on, active levers joined otherwise", () => {
  const off = { agentsChanged: false, steering: false, proxy: false, toolSurface: false, cli: false, subagent: false };
  assert.equal(kiroLeverLabel(off), "baseline");
  assert.equal(kiroLeverLabel({ ...off, agentsChanged: true, proxy: true, subagent: true }), "hygiene+proxy+subagent");
});

test("isContinuedSession: only a chat opened before the run and used during it", () => {
  const since = Date.parse("2026-11-25T10:00:00Z");
  assert.equal(isContinuedSession("2026-11-25T09:00:00Z", "2026-11-25T10:05:00Z", since), true);
  assert.equal(isContinuedSession("2026-11-25T09:00:00Z", "2026-11-25T09:30:00Z", since), false);
  assert.equal(isContinuedSession("2026-11-25T10:01:00Z", "2026-11-25T10:05:00Z", since), false);
});

test("summarizeMessages: counts run_workflow calls (the agent handed the task to a Kiro Workflow)", () => {
  const lines = [
    rec({ type: "tool_call", toolCallId: "w", toolName: "run_workflow", args: { workflowPrompt: "fix it" } }),
    rec({ type: "tool_result", toolCallId: "w", content: "Workflow started" }),
  ];
  assert.equal(summarizeMessages(lines).workflowCalls, 1);
});

test("fieldTree: top-level fields by size, each with its largest children indented", () => {
  const sizes = [
    { path: "fields", chars: 1000 }, { path: "fields.comment", chars: 400 }, { path: "fields.attachment", chars: 100 },
    { path: "changelog", chars: 500 }, { path: "changelog.histories", chars: 495 },
    { path: "schema", chars: 250 },
  ].sort((a, b) => b.chars - a.chars);
  assert.deepEqual(fieldTree(sizes, 8, 1).map((r) => `${"  ".repeat(r.depth)}${r.name}`), ["fields", "  comment", "changelog", "  histories", "schema"]);
  assert.deepEqual(fieldTree(sizes, 2, 4).map((r) => r.path), ["fields", "fields.comment", "fields.attachment", "changelog", "changelog.histories"]);
});
