/** Working title: rename the product here once the team picks a name. */
export const APP_NAME = "Hivemind";
export const APP_TAGLINE = "the shared memory for your coding agents";

const HARNESS: Record<string, string> = {
  "claude-code": "#e0895f",
  codex: "#2dd4bf",
  cursor: "#60a5fa",
  opencode: "#f472b6",
  windsurf: "#a3e635",
};
export const harnessColor = (h: string) => HARNESS[h] ?? "#a1a1aa";

export const STATUS: Record<string, { label: string; cls: string }> = {
  running: { label: "running", cls: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30" },
  waiting: { label: "waiting", cls: "bg-amber-500/15 text-amber-300 ring-amber-500/30" },
  blocked: { label: "blocked", cls: "bg-rose-500/15 text-rose-300 ring-rose-500/40" },
  review: { label: "in review", cls: "bg-violet-500/15 text-violet-300 ring-violet-500/30" },
  done: { label: "done", cls: "bg-zinc-500/15 text-zinc-400 ring-zinc-500/30" },
  failed: { label: "failed", cls: "bg-rose-500/15 text-rose-300 ring-rose-500/40" },
};

export const KIND_ICON: Record<string, string> = {
  start: "▶", prompt: "💬", tool: "🔧", edit: "✏️", command: "⌘", test: "🧪", migration: "🗄",
  error: "💥", fix: "🩹", pr: "🔀", step: "➜", note: "🧠", stop: "■",
};

export function ago(ts: string, now: number) {
  const s = Math.max(0, Math.round((now - new Date(ts).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
