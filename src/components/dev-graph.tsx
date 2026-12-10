"use client";

import { useMemo } from "react";
import type { AgentEvent, Conflict, Session } from "@/lib/registry";
import { harnessColor } from "./theme";

const W = 640, H = 460, CX = W / 2, CY = H / 2, R = 185;

/** Any migration file collapses into one shared "database" resource: that's where agents collide. */
export const resourceOf = (f: string) => (/(^|\/)(migrations|migrate)\//.test(f) ? "db:migrations" : f);
const label = (r: string) => (r === "db:migrations" ? "🗄 DB migrations" : r.split("/").slice(-2).join("/"));
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);

export function DevGraph({
  sessions, events, conflicts, now, selected, onSelect,
}: {
  sessions: Session[]; events: AgentEvent[]; conflicts: Conflict[]; now: number;
  selected: string | null; onSelect: (id: string | null) => void;
}) {
  const graph = useMemo(() => {
    const live = sessions.filter((s) => s.status !== "done");
    const nodes = live.map((s, i) => {
      const a = (i / Math.max(live.length, 1)) * Math.PI * 2 - Math.PI / 2;
      return { s, x: CX + R * Math.cos(a), y: CY + R * Math.sin(a) };
    });
    const pos = new Map(nodes.map((n) => [n.s.id, n]));

    // resource → which sessions touched it, and when last
    const touch = new Map<string, Map<string, number>>();
    for (const e of events) {
      if (!pos.has(e.session_id)) continue;
      for (const f of e.files) {
        const r = resourceOf(f);
        const m = touch.get(r) ?? new Map<string, number>();
        m.set(e.session_id, Math.max(m.get(e.session_id) ?? 0, new Date(e.created_at).getTime()));
        touch.set(r, m);
      }
    }
    const hot = new Map<string, Conflict["severity"]>();
    for (const c of conflicts) if (!c.resolved) {
      const r = resourceOf(c.resource);
      if (hot.get(r) !== "critical") hot.set(r, c.severity);
    }

    const resources = [...touch.entries()].map(([r, who]) => {
      const ids = [...who.keys()];
      const mx = ids.reduce((acc, id) => acc + pos.get(id)!.x, 0) / ids.length;
      const my = ids.reduce((acc, id) => acc + pos.get(id)!.y, 0) / ids.length;
      const h = hash(r);
      if (r === "db:migrations") return { r, who, shared: ids.length > 1, severity: hot.get(r), x: CX, y: CY };
      if (ids.length > 1) {
        // shared files sit on a small inner ring, in the direction of the agents sharing them
        const a = Math.hypot(mx - CX, my - CY) > 8 ? Math.atan2(my - CY, mx - CX) : ((h % 360) * Math.PI) / 180;
        return { r, who, shared: true, severity: hot.get(r), x: CX + 70 * Math.cos(a), y: CY + 70 * Math.sin(a) };
      }
      // private files sit just inside their agent
      return {
        r, who, shared: false, severity: hot.get(r),
        x: CX + (mx - CX) * 0.62 + ((h % 23) - 11) * 2.2,
        y: CY + (my - CY) * 0.62 + (((h >> 5) % 19) - 9) * 2.2,
      };
    });
    return { nodes, pos, resources };
  }, [sessions, events, conflicts]);

  if (!graph.nodes.length) {
    return <div className="grid h-full place-items-center text-sm text-zinc-500">No live agents yet. Hit “Simulate swarm” or connect a harness.</div>;
  }

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" role="img" aria-label="Agents and the files they touch">
      <defs>
        <radialGradient id="core" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.10" />
          <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx={CX} cy={CY} r={R + 30} fill="url(#core)" />
      <circle cx={CX} cy={CY} r={R} fill="none" stroke="#27272a" strokeDasharray="2 6" />

      {graph.resources.map((res) =>
        [...res.who.entries()].map(([sid, at]) => {
          const n = graph.pos.get(sid)!;
          const fresh = now - at < 4000;
          const dim = selected && selected !== sid;
          return (
            <line key={res.r + sid} x1={n.x} y1={n.y} x2={res.x} y2={res.y}
              stroke={res.severity ? (res.severity === "critical" ? "#f43f5e" : "#f59e0b") : harnessColor(n.s.harness)}
              strokeOpacity={dim ? 0.08 : fresh ? 0.95 : 0.35} strokeWidth={fresh ? 2.5 : 1.2}
              className={fresh ? "flow-dash" : undefined} />
          );
        }),
      )}

      {graph.resources.map((res) => (
        <g key={res.r} transform={`translate(${res.x},${res.y})`}>
          {res.severity && <circle r={res.r === "db:migrations" ? 20 : 14} className="conflict-glow"
            fill={res.severity === "critical" ? "#f43f5e" : "#f59e0b"} />}
          <circle r={res.r === "db:migrations" ? 9 : res.shared ? 6 : 4}
            fill={res.severity === "critical" ? "#fb7185" : res.severity ? "#fbbf24" : res.shared ? "#e4e4e7" : "#71717a"} />
          {(res.shared || res.severity || res.r === "db:migrations") && (
            <text y={res.r === "db:migrations" ? -26 : -14} textAnchor="middle" stroke="#050608" strokeWidth={3} paintOrder="stroke" className="fill-zinc-200 text-[10px] font-mono">{label(res.r)}</text>
          )}
          <title>{res.r}</title>
        </g>
      ))}

      {graph.nodes.map(({ s, x, y }) => {
        const c = harnessColor(s.harness);
        const sel = selected === s.id;
        return (
          <g key={s.id} transform={`translate(${x},${y})`} className="cursor-pointer" onClick={() => onSelect(sel ? null : s.id)}>
            {s.status === "running" && <circle r={22} fill={c} className="agent-breathe" />}
            <circle r={17} fill="#09090b" stroke={s.status === "blocked" ? "#f43f5e" : c} strokeWidth={sel ? 4 : 2.5} />
            <text textAnchor="middle" dy={4} className="text-[10px] font-bold" fill={c}>{s.ticket?.split("-")[1] ?? "?"}</text>
            <text y={y > CY ? 34 : -26} textAnchor="middle" className="fill-zinc-200 text-[11px] font-semibold">{s.ticket}</text>
            <text y={y > CY ? 47 : -38} textAnchor="middle" className="fill-zinc-500 text-[9px] font-mono">{s.harness}</text>
          </g>
        );
      })}
    </svg>
  );
}
