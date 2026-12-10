#!/usr/bin/env node
// Claude Code → agent registry. Register for SessionStart, UserPromptSubmit, PostToolUse and Stop
// (see harness/claude-code/settings.example.json). Needs REGISTRY_KEY; REGISTRY_URL defaults to localhost:3000.
// On SessionStart / UserPromptSubmit it prints lessons from other agents, which Claude Code adds to context.
import { execFileSync } from "node:child_process";
import path from "node:path";

const URL_BASE = process.env.REGISTRY_URL ?? "http://localhost:3000";
const KEY = process.env.REGISTRY_KEY;
if (!KEY) process.exit(0); // not configured: never block the agent

const raw = await new Promise((res) => {
  let s = ""; process.stdin.on("data", (c) => (s += c)); process.stdin.on("end", () => res(s || "{}"));
});
let input;
try { input = JSON.parse(raw); } catch { process.exit(0); } // never block the agent on bad input
const cwd = input.cwd ?? process.cwd();
const git = (...args) => {
  try { return execFileSync("git", args, { cwd, encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; }
};
const root = git("rev-parse", "--show-toplevel") || cwd;
const branch = git("branch", "--show-current"); // works before the first commit too
const ticket = (branch.match(/[A-Za-z]+-\d+/)?.[0] ?? "").toUpperCase() || undefined;
// repo-relative paths, so the same file in two worktrees counts as the same resource
const rel = (p) => (p ? path.relative(root, path.resolve(cwd, p)) : null);

const base = { harness: "claude-code", session_id: input.session_id, branch, worktree: root, ticket, flow: process.env.REGISTRY_FLOW };
const post = (route, body) => fetch(`${URL_BASE}/api/${route}`, {
  method: "POST", headers: { "content-type": "application/json", "x-ingest-key": KEY },
  body: JSON.stringify(body), signal: AbortSignal.timeout(3000),
}).then((r) => r.json()).catch(() => null);

const MIGRATION = /(supabase\s+(db|migration)|prisma\s+migrate|drizzle-kit|rails\s+db:migrate|alembic|knex\s+migrate|sequelize\s+db:migrate)/i;
const TEST = /\b(test|vitest|jest|pytest|playwright|cargo test|go test)\b/i;

async function recall(q) {
  const r = await post("recall", { q, harness: "claude-code", session_id: input.session_id });
  if (r?.context) process.stdout.write(r.context + "\n");
}

switch (input.hook_event_name) {
  case "SessionStart":
    await post("ingest", { ...base, kind: "start", summary: `Session ${input.source ?? "started"} on ${branch || "?"}` });
    await recall(`${branch} ${ticket ?? ""}`);
    break;
  case "UserPromptSubmit":
    await post("ingest", { ...base, kind: "prompt", summary: String(input.prompt ?? "").slice(0, 200) });
    await recall(String(input.prompt ?? ""));
    break;
  case "PostToolUse": {
    const t = input.tool_name, ti = input.tool_input ?? {}, tr = input.tool_response ?? {};
    if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(t)) {
      const f = rel(ti.file_path ?? ti.notebook_path);
      const isMig = f && /(^|\/)(migrations|migrate)\//.test(f);
      await post("ingest", { ...base, kind: isMig ? "migration" : "edit", summary: `${t} ${f}`, files: f ? [f] : [] });
    } else if (t === "Bash") {
      const cmd = String(ti.command ?? "");
      const out = [tr.stdout, tr.stderr].filter(Boolean).join("\n");
      const failed = tr.interrupted || /(^|\n)(error|fatal|failed|FAIL)\b|exit code [1-9]/i.test(String(tr.stderr ?? "") + out.slice(-2000));
      const kind = MIGRATION.test(cmd) ? "migration" : TEST.test(cmd) ? "test" : failed ? "error" : "command";
      const event = { ...base, kind, summary: cmd.slice(0, 200), ok: !failed, detail: failed ? out.slice(-1500) : undefined };
      // a failed test/migration is also an error, so the dream cycle can pair it with whatever fixes it
      const batch = failed && kind !== "error"
        ? [event, { ...base, kind: "error", summary: `${kind === "test" ? "Tests" : "Migration"} failed: ${cmd.slice(0, 120)}`, detail: out.slice(-1500) }]
        : event;
      await post("ingest", batch);
    } else if (t && !["Read", "Grep", "Glob", "LS", "TodoWrite"].includes(t)) {
      await post("ingest", { ...base, kind: "tool", summary: t });
    }
    break;
  }
  case "Stop":
    await post("ingest", { ...base, kind: "note", summary: "Turn finished" });
    break;
}
process.exit(0);
