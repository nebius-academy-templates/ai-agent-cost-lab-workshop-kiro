/**
 * Turns the `kiro-cli chat --output-format stream-json` events into short readable log lines, so a
 * headless run shows what Kiro is doing while it works. Pure and synchronous: feed it one line of the
 * stream at a time and it returns the lines to print. Unknown events produce nothing.
 */
const MAX = 110;

const oneLine = (s: string, max = MAX): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

interface Update {
  sessionUpdate?: string;
  toolCallId?: string;
  title?: string;
  kind?: string;
  status?: string;
  rawInput?: Record<string, unknown>;
  content?: { text?: string };
}

/** Path shown relative to the app folder when it is inside it. */
function shortPath(p: unknown): string {
  const s = String(p ?? "");
  const i = s.indexOf("apps/angular-demo/");
  return i >= 0 ? s.slice(i + "apps/angular-demo/".length) : s;
}

/** One line for a tool call: what Kiro is about to do. */
export function describeToolCall(u: Update): string {
  const title = u.title ?? "tool";
  const input = u.rawInput ?? {};
  if (title === "Tool Load") return `loads tool ${String(input.id ?? "").replace(/^tool::/, "")}`;
  if (title.startsWith("@")) return `MCP ${title.slice(1)} ${oneLine(JSON.stringify(input), 60)}`;
  if (u.kind === "execute" || title === "Run Command") return `runs: ${oneLine(String(input.command ?? ""))}`;
  if (u.kind === "read" || title === "Read File") return `reads ${shortPath(input.path)}`;
  if (u.kind === "edit" || /write|replace|edit/i.test(title)) return `${title.toLowerCase()} ${shortPath(input.path)}`.trim();
  if (u.kind === "search" || /search|grep/i.test(title)) return `${title.toLowerCase()}: ${oneLine(JSON.stringify(input), 70)}`;
  return `${title.toLowerCase()} ${oneLine(JSON.stringify(input), 70)}`.trim();
}

export class StreamLogger {
  private message = "";
  private lastMessage = "";
  private readonly calls = new Map<string, string>();
  /** Number of tool calls seen so far. */
  toolCalls = 0;
  /** Status of the run once `runFinished` was seen. */
  status: string | undefined;
  /** Kiro's last message before it stopped: its report. */
  get report(): string { return this.lastMessage; }

  /** `stamp` is the elapsed time shown at the start of each line, e.g. "00:12". */
  feed(line: string, stamp: string): string[] {
    let event: { type?: string; data?: Record<string, unknown> };
    try { event = JSON.parse(line) as typeof event; } catch { return []; }
    const out: string[] = [];
    const say = (text: string): void => { out.push(`  [${stamp}] ${text}`); };
    const flush = (): void => {
      const text = oneLine(this.message, 220);
      if (text) { say(`💬 ${text}`); this.lastMessage = this.message.trim(); }
      this.message = "";
    };

    if (event.type === "runFinished") {
      flush();
      this.status = String(event.data?.status ?? "finished");
      return out;
    }
    if (event.type !== "sessionUpdate") return out;
    const u = (event.data?.update ?? {}) as Update;
    switch (u.sessionUpdate) {
      case "agent_message_chunk":
        this.message += u.content?.text ?? "";
        break;
      case "tool_call": {
        flush();
        this.toolCalls += 1;
        const text = describeToolCall(u);
        if (u.toolCallId) this.calls.set(u.toolCallId, text);
        say(`▸ ${text}`);
        break;
      }
      case "tool_call_update":
        if (u.status === "failed") say(`✗ failed: ${this.calls.get(u.toolCallId ?? "") ?? u.title ?? "tool call"}`);
        break;
      default:
        break;
    }
    return out;
  }

  /** Print whatever message is still buffered (end of stream without `runFinished`). */
  end(stamp: string): string[] {
    const text = oneLine(this.message, 220);
    this.message = "";
    if (!text) return [];
    this.lastMessage = text;
    return [`  [${stamp}] 💬 ${text}`];
  }
}
