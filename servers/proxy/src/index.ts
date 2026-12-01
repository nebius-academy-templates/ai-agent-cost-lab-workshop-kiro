/**
 * MCP proxy — SCAFFOLD (болванка): a pure passthrough between the agent and the 5 bloated MCP servers.
 *
 * One Express process on :9100. Each upstream is reached via `POST /mcp?target=<server>`, so server/tool
 * NAMES are preserved (the agent still sees `jira`, `jira_get_issue`, …) — `.mcp-proxy.json` just points
 * each of the 5 entries at this port. By default it forwards listTools/callTool UNCHANGED.
 *
 * Run 3 exercise: add compaction in the two request handlers below (strip bloat from results, the
 * FILLER tail from tool descriptions, dedup-cache repeats). Reference answer: workshop/proxy/index.ts
 * (or `npm run proxy:solution` to drop it in), then `npm run proxy:rebuild`.
 *
 * Kiro workshop, round 3: the filter is already wired. Fill DROP_FIELDS with the field names you
 * found in round 1 (`npm run kiro:inspect` lists the largest fields of each cut response), then
 * `npm run proxy:rebuild` and `npm run kiro:run`. Empty set = plain passthrough.
 *
 *   npm start   # passthrough on :9100
 */
import express from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const UPSTREAM: Record<string, number> = { jira: 9001, github: 9002, confluence: 9003, sentry: 9004, testrail: 9005 };
const PORT = Number(process.env.PORT ?? 9100);
// In docker-compose each MCP service is reachable by its name (jira:9001, …); on the host it's localhost.
const IN_DOCKER = process.env.IN_DOCKER === "1";

// ── Upstream clients (lazy, cached per target across requests) ──────────
const clients = new Map<string, Promise<Client>>();
function upstream(target: string): Promise<Client> {
  let c = clients.get(target);
  if (!c) {
    const client = new Client({ name: "proxy", version: "1.0.0" });
    const host = IN_DOCKER ? target : "localhost";
    const transport = new StreamableHTTPClientTransport(new URL(`http://${host}:${UPSTREAM[target]}/mcp`));
    c = client.connect(transport).then(() => client);
    clients.set(target, c);
  }
  return c;
}

// ── Field filter (Kiro workshop, round 3) ────────────────────────────────
// Field names to remove from every tool result, at any depth. Names ending in "*" match a prefix
// (e.g. "customfield_*"). Remove only what the fix never needs: if the quality gate starts failing,
// you removed too much.
const DROP_FIELDS = new Set<string>([
  // Jira: change history, rendered duplicates, schema, attachments, worklogs, avatars, custom fields.
  "changelog", "renderedFields", "names", "schema", "attachment", "worklog", "updateAuthor", "avatarUrls", "customfield_*",
  // Confluence: body duplicate and page tree.
  "bodyStorage", "ancestors", "children", "history",
  // Sentry: breadcrumbs and request context.
  "breadcrumbs", "contexts", "request", "sdk", "preContext", "postContext", "vars",
  // TestRail and GitHub: status history, check runs.
  "status_history", "check_runs",
  // Metadata block added to most responses.
  "metadata", "createdBy", "createdAt", "lastReviewedBy", "lastReviewedAt", "reviewIntervalDays",
  "ownerTeam", "stakeholderTeams", "correlationId", "auditTrailUrl", "viewCount", "uniqueViewers",
  "contributors", "watchers", "searchMetadata",
]);

const dropped = (key: string): boolean =>
  DROP_FIELDS.has(key) || [...DROP_FIELDS].some((f) => f.endsWith("*") && key.startsWith(f.slice(0, -1)));

function dropFields(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(dropFields);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (!dropped(k)) out[k] = dropFields(v);
  return out;
}

/** Apply the filter to the JSON text parts of a tool result; non-JSON text passes unchanged. */
function filterResult<T>(result: T): T {
  const parts = (result as { content?: unknown }).content;
  if (DROP_FIELDS.size === 0 || !Array.isArray(parts)) return result;
  const content = parts.map((part: { type?: string; text?: string }) => {
    if (part?.type !== "text" || typeof part.text !== "string") return part;
    try { return { ...part, text: JSON.stringify(dropFields(JSON.parse(part.text))) }; } catch { return part; }
  });
  return { ...result, content };
}

// ── Agent-facing HTTP (stateless server per request, like the mocks) ────
const app = express();
app.use(express.json({ limit: "8mb" }));
app.get("/health", (_req, res) => res.json({ status: "ok", mode: DROP_FIELDS.size ? `filter (${DROP_FIELDS.size} fields)` : "passthrough" }));

app.post("/mcp", async (req, res) => {
  const target = String(req.query.target ?? "");
  if (!UPSTREAM[target]) {
    res.status(400).json({ jsonrpc: "2.0", error: { code: -32602, message: `unknown target: ${target}` }, id: null });
    return;
  }

  const server = new Server({ name: `proxy:${target}`, version: "1.0.0" }, { capabilities: { tools: {} } });
  // Passthrough: forward to the upstream unchanged. Run 3 = compact here (see workshop/proxy/index.ts).
  server.setRequestHandler(ListToolsRequestSchema, async () => (await upstream(target)).listTools());
  server.setRequestHandler(CallToolRequestSchema, async (request) => filterResult(await (await upstream(target)).callTool(request.params)));

  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => { void transport.close(); void server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch {
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "proxy error" }, id: null });
    }
  }
});

app.get("/mcp", (_req, res) => res.status(405).json({ error: "method_not_allowed" }));

app.listen(PORT, () => console.log(`[proxy] streamable-http on :${PORT} (passthrough) → ${Object.keys(UPSTREAM).join(", ")}`));
