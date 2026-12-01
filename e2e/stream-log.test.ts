/** Tests for the stream log.  npm run test:usage */
import { test } from "node:test";
import assert from "node:assert/strict";
import { StreamLogger, describeToolCall } from "./stream-log.js";

const upd = (u: Record<string, unknown>): string => JSON.stringify({ type: "sessionUpdate", data: { update: u } });

test("describeToolCall: commands, reads, tool loads and MCP calls read as plain lines", () => {
  assert.equal(describeToolCall({ title: "Run Command", kind: "execute", rawInput: { command: "cat TASK.md;\n git status" } }), "runs: cat TASK.md; git status");
  assert.equal(describeToolCall({ title: "Read File", kind: "read", rawInput: { path: "/x/apps/angular-demo/src/a.ts" } }), "reads src/a.ts");
  assert.equal(describeToolCall({ title: "Tool Load", rawInput: { id: "tool::jira::jira_get_issue" } }), "loads tool jira::jira_get_issue");
  assert.equal(describeToolCall({ title: "@jira/jira_get_issue", rawInput: { issueKey: "JIRA-0321" } }), 'MCP jira/jira_get_issue {"issueKey":"JIRA-0321"}');
});

test("StreamLogger: message chunks are joined into one line before the next tool call", () => {
  const log = new StreamLogger();
  assert.deepEqual(log.feed(upd({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Now the " } }), "00:01"), []);
  log.feed(upd({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "code." } }), "00:02");
  const lines = log.feed(upd({ sessionUpdate: "tool_call", toolCallId: "a", title: "Read File", kind: "read", rawInput: { path: "TASK.md" } }), "00:03");
  assert.deepEqual(lines, ["  [00:03] 💬 Now the code.", "  [00:03] ▸ reads TASK.md"]);
  assert.equal(log.toolCalls, 1);
});

test("StreamLogger: failed tool calls are shown, thoughts and unknown events are not, runFinished sets the report", () => {
  const log = new StreamLogger();
  log.feed(upd({ sessionUpdate: "tool_call", toolCallId: "a", title: "Run Command", kind: "execute", rawInput: { command: "npm test" } }), "00:01");
  assert.deepEqual(log.feed(upd({ sessionUpdate: "tool_call_update", toolCallId: "a", status: "failed" }), "00:02"), ["  [00:02] ✗ failed: runs: npm test"]);
  assert.deepEqual(log.feed(upd({ sessionUpdate: "agent_thought_chunk", content: { text: "hmm" } }), "00:03"), []);
  assert.deepEqual(log.feed("not json", "00:03"), []);
  log.feed(upd({ sessionUpdate: "agent_message_chunk", content: { text: "All done." } }), "00:04");
  assert.deepEqual(log.feed(JSON.stringify({ type: "runFinished", data: { status: "success" } }), "00:05"), ["  [00:05] 💬 All done."]);
  assert.equal(log.status, "success");
  assert.equal(log.report, "All done.");
});
