"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { hasSupabaseEnv } from "@/lib/supabase/env";

const SPLASHES = [
  "Now in 3D!",
  "Elo-rated!",
  "Powered by Postgres!",
  "Clack!",
  "100% ink-free!",
  "Real physics!",
  "Also try pencils!",
  "Bic Lee approves!",
  "Row Level Secure!",
];

export function Splash() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % SPLASHES.length), 2600);
    return () => clearInterval(t);
  }, []);
  return <span className="mc-splash inline-block text-sm sm:text-xl">{SPLASHES[i]}</span>;
}

type Leader = { id: string; name: string; rating: number; wins: number; losses: number };

/** Live leaderboard: Postgres Changes on pen_players re-sorts it the moment a match ends. */
export function Leaderboard() {
  const [rows, setRows] = useState<Leader[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!hasSupabaseEnv) return;
    const sb = createClient();
    const load = async () => {
      const { data, error } = await sb
        .from("pen_players")
        .select("id,name,rating,wins,losses")
        .order("rating", { ascending: false })
        .order("wins", { ascending: false })
        .limit(10);
      if (error) setFailed(true);
      else setRows(data as Leader[]);
    };
    const ch = sb
      .channel("pen-leaderboard")
      .on("postgres_changes", { event: "*", schema: "public", table: "pen_players" }, load)
      .subscribe((s) => s === "SUBSCRIBED" && load());
    return () => {
      sb.removeChannel(ch);
    };
  }, []);

  return (
    <div className="mc-panel p-4">
      <h2 className="font-pixel-title mb-4 text-center text-sm text-[#ffff55] sm:text-base">Leaderboard</h2>
      {failed || !hasSupabaseEnv ? (
        <p className="text-center text-xl text-zinc-400">Leaderboard offline. Run the SQL setup.</p>
      ) : !rows ? (
        <p className="text-center text-xl text-zinc-400">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-center text-xl text-zinc-400">No ranked fights yet. Be the first!</p>
      ) : (
        <ol className="flex flex-col gap-1.5">
          {rows.map((r, i) => (
            <li key={r.id} className="mc-slot flex items-center gap-3 px-2 py-0.5 text-xl text-black sm:text-2xl">
              <span className="w-8 text-center">{["🥇", "🥈", "🥉"][i] ?? i + 1}</span>
              <span className="flex-1 truncate">{r.name}</span>
              <span className="text-[#1a5c1a]">{r.rating}</span>
              <span className="w-16 text-right text-zinc-700">
                {r.wins}-{r.losses}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
