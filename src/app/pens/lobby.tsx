"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { usePlayer, type PenRoom } from "@/lib/pens/player";

type Leader = { id: string; name: string; wins: number; losses: number };

export default function Lobby() {
  const router = useRouter();
  const { userId, name, hasName, saveName, error } = usePlayer();
  const [draft, setDraftName] = useState<string | null>(null);
  const draftName = draft ?? name;
  const [rooms, setRooms] = useState<PenRoom[]>([]);
  const [leaders, setLeaders] = useState<Leader[]>([]);
  const [online, setOnline] = useState(0);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadRooms = useCallback(async () => {
    const since = new Date(Date.now() - 30 * 60_000).toISOString();
    const { data } = await createClient()
      .from("pen_rooms")
      .select("*")
      .gte("updated_at", since)
      .order("updated_at", { ascending: false })
      .limit(20);
    setRooms((data as PenRoom[]) ?? []);
  }, []);

  const loadLeaders = useCallback(async () => {
    const { data } = await createClient()
      .from("pen_players")
      .select("id,name,wins,losses")
      .order("wins", { ascending: false })
      .order("losses", { ascending: true })
      .limit(10);
    setLeaders((data as Leader[]) ?? []);
  }, []);

  useEffect(() => {
    if (!userId) return;
    const supabase = createClient();
    const ch = supabase
      .channel("pens-lobby", { config: { presence: { key: userId } } })
      .on("postgres_changes", { event: "*", schema: "public", table: "pen_rooms" }, loadRooms)
      .on("postgres_changes", { event: "*", schema: "public", table: "pen_players" }, loadLeaders)
      .on("presence", { event: "sync" }, () => setOnline(Object.keys(ch.presenceState()).length))
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        ch.track({ at: Date.now() });
        loadRooms();
        loadLeaders();
      });
    return () => {
      supabase.removeChannel(ch);
    };
  }, [userId, loadRooms, loadLeaders]);

  async function createRoom() {
    setBusy(true);
    const { data, error } = await createClient().rpc("pen_create_room");
    setBusy(false);
    if (error) return setMsg(error.message);
    router.push(`/pens/${(data as PenRoom).id}`);
  }

  async function joinByCode(e: React.FormEvent) {
    e.preventDefault();
    const { data } = await createClient()
      .from("pen_rooms")
      .select("id")
      .eq("code", code.trim().toUpperCase())
      .maybeSingle();
    if (!data) return setMsg("No room with that code.");
    router.push(`/pens/${data.id}`);
  }

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-8">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-black tracking-tight sm:text-5xl">
            <span className="text-sky-400">Pen</span> <span className="text-pink-400">Fight</span>
          </h1>
          <p className="mt-1 text-zinc-400">Flick your pen. Knock theirs off the desk. Live, 1v1, anyone can watch. <a href="/pens/practice" className="text-sky-400 underline">Practice offline</a></p>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-zinc-800 px-3 py-1 text-sm text-zinc-300">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" /> {online} online
        </div>
      </header>

      {error && <p className="mb-6 rounded-lg border border-red-900 bg-red-950/50 p-3 text-sm text-red-300">{error}</p>}
      {msg && (
        <p className="mb-6 rounded-lg border border-amber-900 bg-amber-950/40 p-3 text-sm text-amber-200" onClick={() => setMsg(null)}>
          {msg}
        </p>
      )}

      <section className="mb-8 rounded-2xl border border-zinc-800 bg-zinc-950/60 p-5">
        <form
          className="flex flex-wrap items-center gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await saveName(draftName)) {
              setMsg(null);
              setDraftName(null);
            }
          }}
        >
          <label className="text-sm text-zinc-400" htmlFor="name">
            Your fighter name
          </label>
          <input
            id="name"
            value={draftName}
            maxLength={20}
            onChange={(e) => setDraftName(e.target.value)}
            placeholder="e.g. Bic Lee"
            className="w-48 rounded-lg border border-zinc-700 bg-black/40 px-3 py-2 outline-none focus:border-sky-500"
          />
          <button
            disabled={!userId || !draftName.trim() || draftName.trim() === name}
            className="rounded-lg border border-zinc-700 px-3 py-2 text-sm hover:bg-zinc-900 disabled:opacity-40"
          >
            {hasName ? "Rename" : "Save"}
          </button>
          <div className="ml-auto flex flex-wrap gap-3">
            <button
              type="button"
              onClick={createRoom}
              disabled={!hasName || busy}
              className="rounded-lg bg-gradient-to-r from-sky-500 to-pink-500 px-5 py-2 font-bold text-white shadow-lg shadow-pink-500/20 disabled:opacity-40"
            >
              + New room
            </button>
          </div>
        </form>
        <form onSubmit={joinByCode} className="mt-4 flex flex-wrap items-center gap-3">
          <label className="text-sm text-zinc-400" htmlFor="code">
            Have a code?
          </label>
          <input
            id="code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="ABC12"
            maxLength={5}
            className="w-28 rounded-lg border border-zinc-700 bg-black/40 px-3 py-2 font-mono uppercase tracking-widest outline-none focus:border-pink-500"
          />
          <button disabled={!code.trim()} className="rounded-lg border border-zinc-700 px-3 py-2 text-sm hover:bg-zinc-900 disabled:opacity-40">
            Go
          </button>
          {!hasName && userId && <span className="text-sm text-zinc-500">Save a name to create or join rooms.</span>}
        </form>
      </section>

      <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
        <section>
          <h2 className="mb-3 text-lg font-semibold">Rooms</h2>
          {rooms.length === 0 && <p className="text-sm text-zinc-500">No rooms yet. Create one and share the code.</p>}
          <ul className="grid gap-3 sm:grid-cols-2">
            {rooms.map((r) => {
              const mine = r.host_id === userId || r.guest_id === userId;
              const label = mine ? "Resume" : r.status === "waiting" ? "Join" : "Watch";
              return (
                <li key={r.id}>
                  <button
                    onClick={() => router.push(`/pens/${r.id}`)}
                    className="group flex w-full items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 text-left transition hover:border-zinc-600"
                  >
                    <div>
                      <div className="font-semibold">
                        <span className="text-sky-400">{r.host_name}</span>
                        <span className="mx-2 text-zinc-600">vs</span>
                        <span className={r.guest_name ? "text-pink-400" : "text-zinc-600 italic"}>{r.guest_name ?? "open seat"}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-xs text-zinc-500">
                        <span className="font-mono tracking-widest">{r.code}</span>
                        <StatusPill status={r.status} />
                      </div>
                    </div>
                    <span className="rounded-lg bg-zinc-900 px-3 py-1.5 text-sm font-medium group-hover:bg-zinc-800">{label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section>
          <h2 className="mb-3 text-lg font-semibold">🏆 Leaderboard</h2>
          <ol className="overflow-hidden rounded-xl border border-zinc-800">
            {leaders.length === 0 && <li className="p-4 text-sm text-zinc-500">No fights yet.</li>}
            {leaders.map((l, i) => (
              <li
                key={l.id}
                className={`flex items-center gap-3 border-b border-zinc-900 px-4 py-2.5 last:border-0 ${l.id === userId ? "bg-sky-500/10" : ""}`}
              >
                <span className="w-6 text-center font-mono text-zinc-500">{["🥇", "🥈", "🥉"][i] ?? i + 1}</span>
                <span className="flex-1 truncate font-medium">{l.name}</span>
                <span className="font-mono text-sm">
                  <span className="text-emerald-400">{l.wins}W</span> <span className="text-zinc-500">{l.losses}L</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </main>
  );
}

function StatusPill({ status }: { status: PenRoom["status"] }) {
  const cls =
    status === "waiting"
      ? "bg-emerald-500/15 text-emerald-300"
      : status === "playing"
        ? "bg-amber-500/15 text-amber-300"
        : "bg-zinc-800 text-zinc-400";
  return <span className={`rounded-full px-2 py-0.5 ${cls}`}>{status === "waiting" ? "open" : status === "playing" ? "live" : "done"}</span>;
}
