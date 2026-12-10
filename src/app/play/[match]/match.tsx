"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";
import Arena, { type ArenaApi } from "@/components/pens/arena";
import { Hud, Overlay } from "@/components/pens/ui";
import { createClient } from "@/lib/supabase/client";
import { usePlayer, type PenMatch } from "@/lib/pens/player";
import { START, loserAfter, type PenState, type Shot, type Side } from "@/lib/pens/physics";
import { SIDE_COLORS, type Aim } from "@/lib/pens/scene";

export default function Match() {
  const { match: matchId } = useParams<{ match: string }>();
  const { userId } = usePlayer();
  const [match, setMatch] = useState<PenMatch | null>(null);
  const [missing, setMissing] = useState(false);
  const [shooting, setShooting] = useState(false);
  const [present, setPresent] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const api = useRef<ArenaApi | null>(null);
  const channel = useRef<RealtimeChannel | null>(null);
  const matchRef = useRef<PenMatch | null>(null);
  const local = useRef(false); // our own shot is being simulated
  const lastAim = useRef(0);
  const lastFrame = useRef(0);

  const applyMatch = useCallback((m: PenMatch) => {
    const first = !matchRef.current;
    matchRef.current = m;
    setMatch(m);
    if (!local.current) api.current?.setTarget(m.state ?? START, first || !m.state);
  }, []);

  useEffect(() => {
    if (!userId) return;
    const sb = createClient();
    const ch = sb
      .channel(`pen-match:${matchId}`, { config: { broadcast: { self: false }, presence: { key: userId } } })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "pen_matches", filter: `id=eq.${matchId}` }, (p) =>
        applyMatch(p.new as PenMatch),
      )
      .on("broadcast", { event: "frame" }, ({ payload }) => {
        if (local.current) return;
        api.current?.setAim(null);
        api.current?.setTarget(payload as PenState);
      })
      .on("broadcast", { event: "aim" }, ({ payload }) => {
        if (!local.current) api.current?.setAim(payload as Aim);
      })
      .on("presence", { event: "sync" }, () => setPresent(Object.keys(ch.presenceState())))
      .subscribe(async (s) => {
        if (s !== "SUBSCRIBED") return;
        ch.track({ at: Date.now() });
        const { data } = await sb.from("pen_matches").select("*").eq("id", matchId).maybeSingle();
        if (data) applyMatch(data as PenMatch);
        else setMissing(true);
      });
    channel.current = ch;
    return () => {
      sb.removeChannel(ch);
      channel.current = null;
    };
  }, [userId, matchId, applyMatch]);

  const mySide: Side | null = match && userId ? (match.host_id === userId ? "host" : match.guest_id === userId ? "guest" : null) : null;
  const turnSide: Side | null = match?.turn ? (match.turn === match.host_id ? "host" : "guest") : null;
  const myTurn = !!mySide && match?.status === "playing" && turnSide === mySide && !shooting;
  const oppId = mySide === "host" ? match?.guest_id : mySide === "guest" ? match?.host_id : null;
  const oppOnline = !!oppId && present.includes(oppId);
  const watching = present.filter((p) => p !== match?.host_id && p !== match?.guest_id).length;
  const names = useMemo(
    () => ({ host: match?.host_name ?? "", guest: match?.guest_name ?? "" }),
    [match?.host_name, match?.guest_name],
  );

  async function onShot(shot: Shot) {
    const m = matchRef.current;
    if (!api.current || !m || !mySide) return;
    local.current = true;
    setShooting(true);
    channel.current?.send({ type: "broadcast", event: "aim", payload: null });
    const final = await api.current.play(shot, (s) => {
      const now = performance.now();
      if (now - lastFrame.current < 50) return; // ~20 network frames/s; receivers interpolate
      lastFrame.current = now;
      channel.current?.send({ type: "broadcast", event: "frame", payload: s });
    });
    channel.current?.send({ type: "broadcast", event: "frame", payload: final });
    const loser = loserAfter(mySide, final);
    const loserId = loser ? (loser === "host" ? m.host_id : m.guest_id) : null;
    const { data, error } = await createClient().rpc("pen_end_turn", { p_match: m.id, p_state: final, p_loser: loserId });
    local.current = false;
    setShooting(false);
    if (error) setMsg(error.message);
    else applyMatch(data as PenMatch);
  }

  function onAim(aim: Aim) {
    const now = performance.now();
    if (aim && now - lastAim.current < 70) return;
    lastAim.current = now;
    channel.current?.send({ type: "broadcast", event: "aim", payload: aim });
  }

  async function resign() {
    if (!confirm("Resign this match?")) return;
    const { data } = await createClient().rpc("pen_forfeit", { p_match: matchId });
    if (data) applyMatch(data as PenMatch);
  }

  if (missing)
    return (
      <Overlay>
        <p className="mb-6 text-3xl text-white">Match not found.</p>
        <Link href="/play/online" className="mc-btn">
          Find a match
        </Link>
      </Overlay>
    );

  const won = match?.winner_id && match.winner_id === userId;
  const winnerSide: Side | null = match?.winner_id ? (match.winner_id === match.host_id ? "host" : "guest") : null;
  const status = !match
    ? "Connecting…"
    : match.status === "finished"
      ? ""
      : shooting
        ? "Flying…"
        : myTurn
          ? "Your turn: grab your pen, pull back, let go"
          : mySide
            ? `${turnSide ? names[turnSide] : "Opponent"} is aiming…`
            : `Spectating · ${turnSide ? names[turnSide] : ""}'s turn`;

  return (
    <main className="relative flex h-dvh flex-col overflow-hidden bg-[#0d0b14] font-pixel">
      <Hud
        left={`${names.host || "…"} (${match?.host_rating ?? "-"})`}
        right={`${names.guest || "…"} (${match?.guest_rating ?? "-"})`}
        score={`${match?.shots ?? 0} shots`}
        turn={match?.status === "playing" ? turnSide : null}
      />
      <div className="pointer-events-none absolute right-3 top-16 z-10 flex flex-col items-end gap-1 text-xl text-zinc-300 [text-shadow:2px_2px_0_#000]">
        {mySide && <span>{oppOnline ? "🟢 opponent connected" : "🟠 opponent away"}</span>}
        <span>👀 {watching} watching</span>
      </div>
      <Arena
        className="min-h-0 flex-1"
        mySide={mySide}
        canShoot={myTurn}
        turn={match?.status === "playing" ? turnSide : null}
        names={names}
        onShot={onShot}
        onAim={onAim}
        onReady={(a) => {
          api.current = a;
          if (matchRef.current) a.setTarget(matchRef.current.state ?? START, true);
        }}
      />
      <p className="pointer-events-none absolute inset-x-0 bottom-6 text-center text-3xl text-white [text-shadow:3px_3px_0_#000]">{status}</p>
      {msg && <p className="absolute inset-x-0 bottom-16 text-center text-2xl text-[#ff5555]">{msg}</p>}
      {mySide && match?.status === "playing" && (
        <button onClick={resign} className="mc-btn !absolute bottom-4 right-4 z-10 !min-h-0 !px-3 !py-1 !text-xl">
          Resign
        </button>
      )}

      {match?.status === "finished" && (
        <Overlay>
          <p className="mc-title mb-3 text-center text-3xl sm:text-5xl" style={{ color: winnerSide ? SIDE_COLORS[winnerSide].css : "#fff" }}>
            {mySide ? (won ? "Victory!" : "Defeat") : `${winnerSide ? names[winnerSide] : ""} wins!`}
          </p>
          {match.rating_delta != null && (
            <p className="mb-8 text-3xl text-zinc-200">
              {mySide ? (won ? <span className="text-[#55ff55]">+{match.rating_delta} rating</span> : <span className="text-[#ff5555]">−{match.rating_delta} rating</span>) : `±${match.rating_delta} rating`}
            </p>
          )}
          <div className="flex w-72 flex-col gap-3">
            <Link href="/play/online" className="mc-btn mc-btn-green">
              New match
            </Link>
            <Link href="/play/computer" className="mc-btn">
              Play computer
            </Link>
            <Link href="/" className="mc-btn">
              Title screen
            </Link>
          </div>
        </Overlay>
      )}
    </main>
  );
}
