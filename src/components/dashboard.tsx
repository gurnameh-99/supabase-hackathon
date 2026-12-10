"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { AgentEvent, Conflict, Flow, Learning, Project, Session } from "@/lib/registry";
import { DevGraph } from "./dev-graph";
import { APP_NAME, APP_TAGLINE, KIND_ICON, STATUS, ago, harnessColor } from "./theme";

// Browser-only Supabase client, created on first use inside effects/handlers (never during server prerender)
let browserClient: ReturnType<typeof createClient> | null = null;
const sb = () => (browserClient ??= createClient());

type Tab = "conflicts" | "dream" | "review" | "flows" | "connect";
const upsert = <T extends { id: string | number }>(list: T[], row: T) => {
  const i = list.findIndex((x) => x.id === row.id);
  if (i === -1) return [row, ...list];
  const next = list.slice(); next[i] = { ...next[i], ...row }; return next;
};

export function Dashboard() {
  const [project, setProject] = useState<Project | null>(null);
  const [flows, setFlows] = useState<Flow[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [learnings, setLearnings] = useState<Learning[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [now, setNow] = useState(0); // clock starts after mount: Date.now() is not allowed during prerender
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("conflicts");
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(() => fetchAll(sb()).then((r) => {
    if (r.error !== undefined) { setError(r.error); return; }
    setError(null); setProject(r.project); setFlows(r.flows); setSessions(r.sessions);
    setEvents(r.events); setConflicts(r.conflicts); setLearnings(r.learnings);
  }), []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0), t = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);

  // Supabase Realtime: every table streams straight into the UI
  useEffect(() => {
    if (!project) return;
    const supabase = sb();
    const filter = `project_id=eq.${project.id}`;
    const ch = supabase
      .channel(`registry-${project.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "sessions", filter }, (p) => {
        if (p.eventType === "DELETE") setSessions((xs) => xs.filter((x) => x.id !== (p.old as Session).id));
        else setSessions((xs) => { const row = p.new as Session; const i = xs.findIndex((x) => x.id === row.id); return i === -1 ? [...xs, row] : upsert(xs, row); });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "events", filter }, (p) => {
        if (p.eventType === "DELETE") setEvents((xs) => xs.filter((x) => x.id !== (p.old as AgentEvent).id));
        else setEvents((xs) => upsert(xs, p.new as AgentEvent).slice(0, 300));
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "conflicts", filter }, (p) => {
        if (p.eventType === "DELETE") setConflicts((xs) => xs.filter((x) => x.id !== (p.old as Conflict).id));
        else {
          const c = p.new as Conflict;
          if (p.eventType === "INSERT") setToast(c.severity === "critical" ? `🚨 Migration collision between two agents` : `⚠️ Two agents editing ${c.resource}`);
          setConflicts((xs) => upsert(xs, c));
        }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "learnings", filter }, (p) => {
        if (p.eventType === "DELETE") setLearnings((xs) => xs.filter((x) => x.id !== (p.old as Learning).id));
        else {
          if (p.eventType === "INSERT") setToast(`🌙 Dreamed a new lesson: ${(p.new as Learning).title}`);
          setLearnings((xs) => upsert(xs, p.new as Learning));
        }
      })
      .subscribe((status) => setLive(status === "SUBSCRIBED"));
    return () => { void supabase.removeChannel(ch); };
  }, [project]);

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t); }, [toast]);

  const call = async (name: string, route: string, body: unknown = {}) => {
    setBusy(name);
    try {
      const r = await fetch(route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) setToast(`Error: ${j.error ?? r.statusText}`);
      return j;
    } finally { setBusy(null); }
  };
  const simulate = async () => {
    setSelected(null);
    setTimeout(() => void load(), 1200); // previous simulated run is cleared server-side first
    await call("simulate", "/api/simulate", { speed: 900 });
  };

  const byId = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions]);
  const flowById = useMemo(() => new Map(flows.map((f) => [f.id, f])), [flows]);
  const openConflicts = conflicts.filter((c) => !c.resolved);
  const active = sessions.filter((s) => s.status !== "done" && s.status !== "failed");
  const recalls = learnings.reduce((n, l) => n + l.recalls, 0);

  if (error) return <Setup message={error} onRetry={load} />;
  if (!project) return <div className="grid flex-1 place-items-center text-zinc-500">Connecting to Supabase…</div>;

  return (
    <div className="flex min-h-screen flex-col gap-4 p-4 lg:p-6">
      <header className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-gradient-to-br from-cyan-400 to-violet-500 text-xl shadow-[0_0_30px_-5px] shadow-cyan-500/50">⬡</div>
          <div>
            <h1 className="text-lg font-bold tracking-tight">{APP_NAME} <span className="font-normal text-zinc-500">/ {project.name}</span></h1>
            <p className="text-xs text-zinc-500">{APP_TAGLINE}</p>
          </div>
        </div>
        <span className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ring-1 ${live ? "bg-emerald-500/10 text-emerald-300 ring-emerald-500/30" : "bg-zinc-800 text-zinc-400 ring-zinc-700"}`}>
          <span className={`size-1.5 rounded-full ${live ? "animate-pulse bg-emerald-400" : "bg-zinc-500"}`} /> {live ? "Realtime" : "connecting"}
        </span>
        <div className="ml-auto flex gap-2">
          <Btn onClick={() => void call("dream", "/api/dream").then((j) => j?.learned !== undefined && setToast(`🌙 Dream cycle: ${j.learned} new lesson(s)`))} busy={busy === "dream"}>🌙 Dream now</Btn>
          <Btn primary onClick={() => void simulate()} busy={busy === "simulate"}>{busy === "simulate" ? "Swarm running…" : "▶ Simulate swarm"}</Btn>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Agents live" value={active.length} hint={`${sessions.length} sessions total`} />
        <Stat label="Open conflicts" value={openConflicts.length} hint={`${openConflicts.filter((c) => c.severity === "critical").length} critical`} tone={openConflicts.length ? "rose" : undefined} />
        <Stat label="Lessons dreamed" value={learnings.length} hint="errors + fixes, distilled" tone="violet" />
        <Stat label="Cross-agent recalls" value={recalls} hint="lessons reused by other agents" tone="cyan" />
      </section>

      <section className="grid flex-1 gap-4 xl:grid-cols-[minmax(280px,1fr)_minmax(420px,1.6fr)_minmax(300px,1.1fr)]">
        <Panel title="Agent lanes" sub="one per ticket / worktree">
          <div className="flex flex-col gap-2 overflow-y-auto pr-1 xl:max-h-[520px]">
            {sessions.length === 0 && <Empty>No sessions yet.</Empty>}
            {sessions.map((s) => (
              <Lane key={s.id} s={s} flow={s.flow_id ? flowById.get(s.flow_id) : undefined} now={now}
                last={events.find((e) => e.session_id === s.id)} selected={selected === s.id}
                conflicted={openConflicts.some((c) => c.session_a === s.id || c.session_b === s.id)}
                onClick={() => setSelected(selected === s.id ? null : s.id)} />
            ))}
          </div>
        </Panel>

        <Panel title="Dev graph" sub="agents ↔ files they touch · red = collision">
          <div className="h-[460px]">
            <DevGraph sessions={sessions} events={events} conflicts={conflicts} now={now} selected={selected} onSelect={setSelected} />
          </div>
        </Panel>

        <LogStream events={events} byId={byId} selected={selected} now={now} projectId={project.id} />
      </section>

      <section className="rounded-2xl border border-zinc-800/80 bg-zinc-950/60">
        <nav className="flex gap-1 border-b border-zinc-800/80 p-2 text-sm">
          {([
            ["conflicts", `Conflicts (${openConflicts.length})`], ["dream", `Dream journal (${learnings.length})`],
            ["review", `PR review (${sessions.filter((s) => s.pr_url).length})`], ["flows", "Flows"], ["connect", "Connect a harness"],
          ] as [Tab, string][]).map(([t, l]) => (
            <button key={t} onClick={() => setTab(t)}
              className={`rounded-lg px-3 py-1.5 ${tab === t ? "bg-zinc-800 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"}`}>{l}</button>
          ))}
        </nav>
        <div className="p-4">
          {tab === "conflicts" && <Conflicts conflicts={conflicts} byId={byId} now={now} />}
          {tab === "dream" && <DreamJournal learnings={learnings} byId={byId} now={now} />}
          {tab === "review" && <Review sessions={sessions} events={events} conflicts={openConflicts}
            onReview={(id) => void call(`review-${id}`, "/api/review", { session_id: id })} busy={busy} />}
          {tab === "flows" && <Flows flows={flows} sessions={sessions} projectId={project.id}
            onCreate={async (name, steps) => { const f = await call("flow", "/api/flows", { project_id: project.id, name, steps }); if (f?.id) setFlows((xs) => [...xs, f]); }} />}
          {tab === "connect" && <Connect />}
        </div>
      </section>

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-zinc-700 bg-zinc-900/95 px-4 py-3 text-sm shadow-2xl backdrop-blur">{toast}</div>
      )}
    </div>
  );
}

async function fetchAll(supabase: ReturnType<typeof createClient>) {
  const { data: p, error: pErr } = await supabase.from("projects").select("id, name, repo, created_at").order("created_at").limit(1).maybeSingle();
  if (pErr) return { error: pErr.message };
  if (!p) return { error: "No project found. Run supabase/migrations/0002_agent_registry.sql in the SQL editor." };
  const [f, s, e, c, l] = await Promise.all([
    supabase.from("flows").select("*").eq("project_id", p.id),
    supabase.from("sessions").select("*").eq("project_id", p.id).order("started_at"),
    supabase.from("events").select("*").eq("project_id", p.id).order("id", { ascending: false }).limit(300),
    supabase.from("conflicts").select("*").eq("project_id", p.id).order("id", { ascending: false }),
    supabase.from("learnings").select("*").eq("project_id", p.id).order("id", { ascending: false }),
  ]);
  const firstErr = [f, s, e, c, l].find((r) => r.error)?.error;
  if (firstErr) return { error: firstErr.message };
  return {
    project: p as Project, flows: f.data as Flow[], sessions: s.data as Session[], events: e.data as AgentEvent[],
    conflicts: c.data as Conflict[], learnings: l.data as Learning[],
  };
}

/* ───────────────────────────── pieces ───────────────────────────── */

function Btn({ children, onClick, busy, primary }: { children: React.ReactNode; onClick: () => void; busy?: boolean; primary?: boolean }) {
  return (
    <button onClick={onClick} disabled={busy}
      className={`rounded-lg px-3.5 py-2 text-sm font-medium transition disabled:opacity-60 ${primary
        ? "bg-gradient-to-r from-cyan-500 to-violet-500 text-white shadow-lg shadow-cyan-500/20 hover:brightness-110"
        : "border border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"}`}>{children}</button>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: number; hint: string; tone?: "rose" | "violet" | "cyan" }) {
  const color = tone === "rose" ? "text-rose-300" : tone === "violet" ? "text-violet-300" : tone === "cyan" ? "text-cyan-300" : "text-zinc-100";
  return (
    <div className="rounded-2xl border border-zinc-800/80 bg-zinc-950/60 p-4">
      <div className="text-xs uppercase tracking-wider text-zinc-500">{label}</div>
      <div className={`mt-1 text-3xl font-bold tabular-nums ${color}`}>{value}</div>
      <div className="text-xs text-zinc-500">{hint}</div>
    </div>
  );
}

function Panel({ title, sub, children, right }: { title: string; sub?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col rounded-2xl border border-zinc-800/80 bg-zinc-950/60 p-4">
      <div className="mb-3 flex items-baseline gap-2">
        <h2 className="font-semibold">{title}</h2>
        {sub && <span className="text-xs text-zinc-500">{sub}</span>}
        {right && <div className="ml-auto">{right}</div>}
      </div>
      {children}
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <div className="py-6 text-center text-sm text-zinc-500">{children}</div>;

function Lane({ s, flow, last, now, selected, conflicted, onClick }: {
  s: Session; flow?: Flow; last?: AgentEvent; now: number; selected: boolean; conflicted: boolean; onClick: () => void;
}) {
  const st = STATUS[s.status] ?? STATUS.running;
  const stepIdx = flow ? flow.steps.findIndex((x) => x.id === s.current_step) : -1;
  return (
    <button onClick={onClick}
      className={`w-full rounded-xl border p-3 text-left transition ${selected ? "border-cyan-500/60 bg-cyan-500/5" : "border-zinc-800 bg-zinc-900/40 hover:border-zinc-700"} ${conflicted ? "shadow-[inset_3px_0_0_#f43f5e]" : ""}`}>
      <div className="flex items-center gap-2">
        <span className="size-2 rounded-full" style={{ background: harnessColor(s.harness) }} />
        <span className="font-mono text-xs text-zinc-400">{s.harness}</span>
        <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] ring-1 ${st.cls}`}>{st.label}</span>
      </div>
      <div className="mt-1.5 truncate text-sm font-semibold">{s.ticket ?? "untracked"} · {s.title ?? s.branch}</div>
      <div className="truncate font-mono text-[11px] text-zinc-500">⎇ {s.branch ?? "?"}</div>
      {flow && (
        <div className="mt-2 flex gap-1" title={flow.name}>
          {flow.steps.map((x, i) => (
            <div key={x.id} title={x.label}
              className={`h-1.5 flex-1 rounded-full ${i < stepIdx ? "bg-cyan-500/70" : i === stepIdx ? "animate-pulse bg-cyan-300" : "bg-zinc-800"}`} />
          ))}
        </div>
      )}
      {last && <div className="mt-2 truncate text-xs text-zinc-400">{KIND_ICON[last.kind]} {last.summary} <span className="text-zinc-600">· {ago(last.created_at, now)}</span></div>}
    </button>
  );
}

function LogStream({ events, byId, selected, now, projectId }: {
  events: AgentEvent[]; byId: Map<string, Session>; selected: string | null; now: number; projectId: string;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<AgentEvent[] | null>(null);
  useEffect(() => {
    if (!q.trim()) return;
    const t = setTimeout(async () => {
      const { data } = await sb().from("events").select("*").eq("project_id", projectId)
        .textSearch("fts", q, { type: "websearch", config: "english" }).order("id", { ascending: false }).limit(60);
      setHits((data ?? []) as AgentEvent[]);
    }, 250);
    return () => clearTimeout(t);
  }, [q, projectId]);

  const searching = Boolean(q.trim());
  const list = ((searching && hits) || events).filter((e) => !selected || e.session_id === selected).slice(0, 120);
  return (
    <Panel title="Log registry" sub={selected ? `filtered to ${byId.get(selected)?.ticket}` : "every agent, one stream"}>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search all agent logs (Postgres full-text)…"
        className="mb-3 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none placeholder:text-zinc-600 focus:border-cyan-600" />
      <ol className="flex flex-col gap-1 overflow-y-auto pr-1 xl:max-h-[455px]">
        {list.length === 0 && <Empty>{searching ? "No matches." : "Waiting for events…"}</Empty>}
        {list.map((e) => {
          const s = byId.get(e.session_id);
          const fresh = now - new Date(e.created_at).getTime() < 3000;
          return (
            <li key={e.id} className={`rounded-lg px-2 py-1.5 text-xs ${fresh ? "event-in bg-cyan-500/10" : ""} ${e.kind === "error" ? "bg-rose-500/10" : ""}`}>
              <div className="flex items-center gap-2">
                <span className="w-4 text-center">{KIND_ICON[e.kind]}</span>
                <span className="rounded px-1.5 font-mono text-[10px]" style={{ color: harnessColor(s?.harness ?? ""), background: "#ffffff08" }}>{s?.ticket ?? "?"}</span>
                <span className="min-w-0 flex-1 truncate text-zinc-200">{e.summary}</span>
                <span className="text-zinc-600">{ago(e.created_at, now)}</span>
              </div>
              {(e.detail || e.files.length > 0) && (
                <div className="ml-6 mt-0.5 truncate font-mono text-[10px] text-zinc-500">{e.files.join(" ")} {e.detail && `· ${e.detail}`}</div>
              )}
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

function Conflicts({ conflicts, byId, now }: { conflicts: Conflict[]; byId: Map<string, Session>; now: number }) {
  if (!conflicts.length) return <Empty>No collisions. Your agents are playing nicely.</Empty>;
  return (
    <div className="grid gap-2 md:grid-cols-2">
      {conflicts.map((c) => {
        const a = byId.get(c.session_a), b = byId.get(c.session_b);
        return (
          <div key={c.id} className={`rounded-xl border p-3 ${c.severity === "critical" ? "border-rose-500/40 bg-rose-500/5" : "border-amber-500/30 bg-amber-500/5"}`}>
            <div className="flex items-center gap-2 text-sm font-semibold">
              {c.severity === "critical" ? "🚨" : "⚠️"} {c.kind === "migration" ? "Parallel DB migrations" : "Same file, two worktrees"}
              <span className="ml-auto text-xs font-normal text-zinc-500">{ago(c.created_at, now)} ago</span>
            </div>
            <div className="mt-1 font-mono text-xs text-zinc-300">{c.resource}</div>
            <div className="mt-2 text-xs text-zinc-400">
              <b style={{ color: harnessColor(a?.harness ?? "") }}>{a?.ticket}</b> ({a?.branch}) ⟷ <b style={{ color: harnessColor(b?.harness ?? "") }}>{b?.ticket}</b> ({b?.branch})
            </div>
            <div className="mt-2 text-xs text-zinc-500">
              {c.kind === "migration"
                ? "Suggested: serialize. Land one migration first, then rebase the other branch and regenerate its timestamp."
                : "Suggested: let one agent own this file; the other rebases after merge."}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function DreamJournal({ learnings, byId, now }: { learnings: Learning[]; byId: Map<string, Session>; now: number }) {
  if (!learnings.length) return <Empty>Nothing dreamed yet. Errors and their fixes get distilled here by Supabase Cron, or hit “Dream now”.</Empty>;
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {learnings.map((l) => {
        const [hit, fix] = l.lesson.split("\nResolved by: ");
        return (
          <div key={l.id} className="rounded-xl border border-violet-500/25 bg-gradient-to-b from-violet-500/10 to-transparent p-3">
            <div className="flex items-center gap-2 text-xs text-violet-300">
              🌙 from {l.source_session ? byId.get(l.source_session)?.ticket ?? "an agent" : "an agent"}
              <span className="ml-auto text-zinc-500">{ago(l.created_at, now)} ago</span>
            </div>
            <div className="mt-1 text-sm font-semibold">{l.title}</div>
            <div className="mt-1 text-xs text-zinc-400">{hit.replace(/^Hit( \(unresolved so far\))?: /, "")}</div>
            {fix ? <div className="mt-2 rounded-lg bg-emerald-500/10 px-2 py-1 text-xs text-emerald-300">✓ {fix}</div>
              : <div className="mt-2 text-xs text-amber-300">unresolved so far</div>}
            <div className="mt-2 flex items-center gap-2 text-[11px] text-zinc-500">
              <span className="truncate font-mono">{l.files.join(", ")}</span>
              {l.recalls > 0 && <span className="ml-auto shrink-0 rounded-full bg-cyan-500/15 px-2 py-0.5 text-cyan-300">🧠 recalled {l.recalls}×</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Review({ sessions, events, conflicts, onReview, busy }: {
  sessions: Session[]; events: AgentEvent[]; conflicts: Conflict[]; onReview: (id: string) => void; busy: string | null;
}) {
  const prs = sessions.filter((s) => s.pr_url);
  if (!prs.length) return <Empty>No PRs yet. When an agent opens one, it lands here with its tests and collisions.</Empty>;
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {prs.map((s) => {
        const mine = events.filter((e) => e.session_id === s.id);
        const lastTest = mine.find((e) => e.kind === "test");
        const files = new Set(mine.flatMap((e) => e.files));
        const clash = conflicts.filter((c) => c.session_a === s.id || c.session_b === s.id);
        return (
          <div key={s.id} className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3">
            <div className="flex items-center gap-2">
              <span className="size-2 rounded-full" style={{ background: harnessColor(s.harness) }} />
              <a href={s.pr_url!} target="_blank" rel="noreferrer" className="text-sm font-semibold hover:underline">{s.ticket} · {s.title}</a>
              <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] ring-1 ${(STATUS[s.status] ?? STATUS.review).cls}`}>{STATUS[s.status]?.label}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
              <span className={`rounded-full px-2 py-0.5 ${lastTest ? (lastTest.ok ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300") : "bg-zinc-800 text-zinc-400"}`}>
                🧪 {lastTest ? (lastTest.ok ? "local tests passing" : "tests failing") : "no tests run"}
              </span>
              <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-zinc-300">{files.size} files</span>
              {clash.length > 0 && <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-rose-300">⚠ {clash.length} collision(s)</span>}
            </div>
            {s.pr_summary ? (
              <div className="mt-3 space-y-1 rounded-lg bg-zinc-950/80 p-3 text-xs leading-relaxed text-zinc-300">
                {s.pr_summary.split("\n").map((line, i) => <p key={i} dangerouslySetInnerHTML={{ __html: mdLine(line) }} />)}
              </div>
            ) : (
              <button onClick={() => onReview(s.id)} disabled={busy === `review-${s.id}`}
                className="mt-3 rounded-lg border border-violet-500/40 bg-violet-500/10 px-3 py-1.5 text-xs text-violet-200 hover:bg-violet-500/20 disabled:opacity-60">
                {busy === `review-${s.id}` ? "Claude is reading the agent's log…" : "✨ AI review summary"}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Tiny markdown for one line: escape, then **bold**, _italic_, `code`. */
function mdLine(s: string) {
  return s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|\s)_([^_\n]+?)_(?=\s|$)/g, "$1<i>$2</i>").replace(/`(.+?)`/g, "<code>$1</code>");
}

function Flows({ flows, sessions, onCreate }: { flows: Flow[]; sessions: Session[]; projectId: string; onCreate: (name: string, steps: string) => Promise<void> }) {
  const [name, setName] = useState("");
  const [steps, setSteps] = useState("Plan → Code → Tests green → AI review → Merge");
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
      <div className="flex flex-col gap-3">
        {flows.map((f) => (
          <div key={f.id} className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3">
            <div className="flex items-baseline gap-2">
              <span className="font-semibold">{f.name}</span>
              <span className="text-xs text-zinc-500">{sessions.filter((s) => s.flow_id === f.id).length} agents on this loop</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {f.steps.map((x, i) => (
                <span key={x.id} className="flex items-center gap-1.5">
                  <span className="rounded-lg bg-zinc-800 px-2.5 py-1 text-xs">
                    {x.label}
                    {x.gate && <span className="ml-1 text-[10px] text-amber-300">⛩ {x.gate}</span>}
                    <span className="ml-1.5 text-[10px] text-cyan-300">{sessions.filter((s) => s.flow_id === f.id && s.current_step === x.id).length || ""}</span>
                  </span>
                  {i < f.steps.length - 1 && <span className="text-zinc-600">→</span>}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
      <form className="flex flex-col gap-2 rounded-xl border border-zinc-800 p-3"
        onSubmit={async (e) => { e.preventDefault(); await onCreate(name, steps); setName(""); }}>
        <div className="text-sm font-semibold">Shape a new engineering loop</div>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Flow name, e.g. Hotfix"
          className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-cyan-600" />
        <input value={steps} onChange={(e) => setSteps(e.target.value)}
          className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-cyan-600" />
        <p className="text-[11px] text-zinc-500">Agents join a flow with <code>REGISTRY_FLOW</code> and report steps as <code>{`{kind:"step", payload:{step}}`}</code>.</p>
        <button className="rounded-lg bg-zinc-100 px-3 py-2 text-sm font-medium text-zinc-900 disabled:opacity-50" disabled={!name.trim()}>Create flow</button>
      </form>
    </div>
  );
}

function Connect() {
  return (
    <div className="grid gap-4 text-sm lg:grid-cols-2">
      <div className="space-y-2">
        <div className="font-semibold">Claude Code</div>
        <ol className="list-decimal space-y-1 pl-5 text-zinc-400">
          <li>Get your key in the Supabase SQL editor: <code className="text-zinc-200">select ingest_key from projects;</code></li>
          <li>Copy <code className="text-zinc-200">harness/claude-code/settings.example.json</code> into your project&apos;s <code className="text-zinc-200">.claude/settings.json</code>, fill the key and the absolute hook path.</li>
          <li>Every edit, command, test and migration streams here. Before each prompt, the hook injects lessons other agents learned.</li>
        </ol>
      </div>
      <div className="space-y-2">
        <div className="font-semibold">Any other harness (Codex, Cursor, your own)</div>
        <pre className="overflow-x-auto rounded-lg bg-zinc-900 p-3 text-[11px] text-zinc-300">{`curl -X POST http://localhost:3000/api/ingest \\
  -H "x-ingest-key: $KEY" -H "content-type: application/json" \\
  -d '{"harness":"codex","session_id":"abc","ticket":"SHOP-7",
       "kind":"edit","summary":"edit cart","files":["src/cart.ts"]}'

curl -X POST http://localhost:3000/api/recall \\
  -H "x-ingest-key: $KEY" -H "content-type: application/json" \\
  -d '{"q":"stripe webhook","harness":"codex","session_id":"abc"}'`}</pre>
      </div>
    </div>
  );
}

function Setup({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="mx-auto flex max-w-xl flex-1 flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">{APP_NAME}: connect Supabase</h1>
      <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">{message}</p>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-zinc-400">
        <li><code>cp .env.example .env.local</code> and fill in the URL, publishable key and secret key.</li>
        <li>In the SQL editor run <code>supabase/migrations/0001_init.sql</code> then <code>0002_agent_registry.sql</code>.</li>
        <li>Optional: enable <code>pg_cron</code> (Database → Extensions) and re-run 0002 so agents dream every 5 minutes.</li>
      </ol>
      <button onClick={onRetry} className="w-fit rounded-lg bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-900">Retry</button>
    </div>
  );
}
