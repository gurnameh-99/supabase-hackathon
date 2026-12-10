"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { usePlayer, type PenRoom } from "@/lib/pens/player";
import {
  COLORS, MAX_DRAG, PEN, START, TABLE, draw, hitTest, lerpPose, other, simulateShot,
  type Aim, type PenState, type Side,
} from "@/lib/pens/game";

export default function Room() {
  const { room: roomId } = useParams<{ room: string }>();
  const router = useRouter();
  const { userId, name, hasName, saveName, error: playerError } = usePlayer();
  const [room, setRoom] = useState<PenRoom | null>(null);
  const [gone, setGone] = useState(false);
  const [watching, setWatching] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [shooting, setShooting] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const display = useRef<PenState>(START);
  const target = useRef<PenState>(START);
  const fade = useRef<Record<Side, number>>({ host: 1, guest: 1 });
  const aim = useRef<Aim>(null);
  const remoteAim = useRef<Aim>(null);
  const simulating = useRef(false);
  const lastAimSent = useRef(0);
  const roomRef = useRef<PenRoom | null>(null);

  const side: Side | null = room && userId ? (room.host_id === userId ? "host" : room.guest_id === userId ? "guest" : null) : null;
  const turnSide: Side | null = room?.turn ? (room.turn === room.host_id ? "host" : room.turn === room.guest_id ? "guest" : null) : null;
  const myTurn = !!side && room?.status === "playing" && turnSide === side && !shooting;

  const applyRoom = useCallback((r: PenRoom) => {
    const prev = roomRef.current;
    roomRef.current = r;
    setRoom(r);
    if (simulating.current) return;
    const s = r.state ?? START;
    target.current = s;
    // New round or first load: snap instead of gliding
    if (!prev || !r.state || prev.status !== r.status) {
      display.current = s;
      if (!r.state) fade.current = { host: 1, guest: 1 };
    }
  }, []);

  // Load + subscribe: Postgres Changes for room state, Broadcast for live frames/aim, Presence for spectators
  useEffect(() => {
    if (!userId) return;
    const supabase = createClient();
    supabase
      .from("pen_rooms")
      .select("*")
      .eq("id", roomId)
      .maybeSingle()
      .then(({ data }) => (data ? applyRoom(data as PenRoom) : setGone(true)));

    const ch = supabase
      .channel(`pen-room:${roomId}`, { config: { broadcast: { self: false }, presence: { key: userId } } })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "pen_rooms", filter: `id=eq.${roomId}` }, (p) =>
        applyRoom(p.new as PenRoom),
      )
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "pen_rooms", filter: `id=eq.${roomId}` }, () =>
        setGone(true),
      )
      .on("broadcast", { event: "frame" }, ({ payload }) => {
        if (!simulating.current) {
          target.current = payload as PenState;
          remoteAim.current = null;
        }
      })
      .on("broadcast", { event: "aim" }, ({ payload }) => {
        remoteAim.current = payload as Aim;
      })
      .on("presence", { event: "sync" }, () => {
        const r = roomRef.current;
        const ids = Object.keys(ch.presenceState());
        setWatching(ids.filter((k) => k !== r?.host_id && k !== r?.guest_id).length);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") ch.track({ at: Date.now() });
      });
    channelRef.current = ch;
    return () => {
      supabase.removeChannel(ch);
      channelRef.current = null;
    };
  }, [userId, roomId, applyRoom]);

  // Render loop
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const canvas = canvasRef.current, box = boxRef.current;
      if (canvas && box) {
        const cssW = box.clientWidth;
        const dpr = window.devicePixelRatio || 1;
        const w = Math.round(cssW * dpr), h = Math.round(((cssW * TABLE.h) / TABLE.w) * dpr);
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        if (!simulating.current) {
          display.current = {
            host: lerpPose(display.current.host, target.current.host, 0.3),
            guest: lerpPose(display.current.guest, target.current.guest, 0.3),
            fell: target.current.fell,
          };
        }
        const fell = display.current.fell;
        for (const s of ["host", "guest"] as Side[]) {
          const goal = fell?.[s] ? 0 : 1;
          fade.current[s] += (goal - fade.current[s]) * 0.08;
        }
        const r = roomRef.current;
        const ctx = canvas.getContext("2d")!;
        draw(ctx, cssW, display.current, {
          turn: r?.status === "playing" ? (r.turn === r.host_id ? "host" : r.turn === r.guest_id ? "guest" : null) : null,
          names: { host: r?.host_name ?? "", guest: r?.guest_name ?? "" },
          aim: aim.current ?? remoteAim.current,
          fade: fade.current,
        });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  function toWorld(e: React.PointerEvent) {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * TABLE.w, y: ((e.clientY - rect.top) / rect.height) * TABLE.h };
  }

  function onDown(e: React.PointerEvent) {
    if (!myTurn || !side) return;
    const p = toWorld(e);
    const hit = hitTest(display.current[side], p.x, p.y);
    if (hit.dist > PEN.w / 2 + 16) return setMsg("Grab your own pen (the glowing one) and pull back to flick.");
    setMsg(null);
    aim.current = { side, from: hit.point, to: p };
    (e.target as Element).setPointerCapture(e.pointerId);
  }

  function onMove(e: React.PointerEvent) {
    if (!aim.current) return;
    aim.current = { ...aim.current, to: toWorld(e) };
    const now = performance.now();
    if (now - lastAimSent.current > 80) {
      lastAimSent.current = now;
      channelRef.current?.send({ type: "broadcast", event: "aim", payload: aim.current });
    }
  }

  async function onUp() {
    const a = aim.current;
    aim.current = null;
    if (!a || !side || !room) return;
    const dx = a.from.x - a.to.x, dy = a.from.y - a.to.y;
    const len = Math.hypot(dx, dy);
    if (len < 10) {
      channelRef.current?.send({ type: "broadcast", event: "aim", payload: null });
      return;
    }
    simulating.current = true;
    setShooting(true);
    const start: PenState = { host: display.current.host, guest: display.current.guest };
    const final = await simulateShot(
      start,
      { side, hit: a.from, dir: { x: dx / len, y: dy / len }, power: Math.min(len, MAX_DRAG) / MAX_DRAG },
      (s, tick) => {
        display.current = s;
        target.current = s;
        if (tick % 3 === 0) channelRef.current?.send({ type: "broadcast", event: "frame", payload: s });
      },
    );
    channelRef.current?.send({ type: "broadcast", event: "frame", payload: final });
    // Falling off yourself loses (even if you took them with you)
    const loserSide: Side | null = final.fell?.[side] ? side : final.fell?.[other(side)] ? other(side) : null;
    const loserId = loserSide ? (loserSide === "host" ? room.host_id : room.guest_id) : null;
    const { data, error } = await createClient().rpc("pen_end_turn", { p_room: room.id, p_state: final, p_loser: loserId });
    simulating.current = false;
    setShooting(false);
    if (error) setMsg(error.message);
    else applyRoom(data as PenRoom);
  }

  async function join() {
    const { data, error } = await createClient().rpc("pen_join_room", { p_room: roomId });
    if (error) setMsg(error.message);
    else applyRoom(data as PenRoom);
  }

  async function rematch() {
    const { data, error } = await createClient().rpc("pen_rematch", { p_room: roomId });
    if (error) setMsg(error.message);
    else applyRoom(data as PenRoom);
  }

  async function leave() {
    if (room?.status === "playing" && side && !confirm("Leaving now forfeits the match. Leave?")) return;
    if (side) await createClient().rpc("pen_leave", { p_room: roomId });
    router.push("/pens");
  }

  if (gone)
    return (
      <main className="mx-auto max-w-md flex-1 p-8 text-center">
        <p className="mb-4 text-zinc-400">This room is closed.</p>
        <Link href="/pens" className="text-sky-400 underline">
          Back to the lobby
        </Link>
      </main>
    );

  const winnerName = room?.winner_id ? (room.winner_id === room.host_id ? room.host_name : room.guest_name) : null;
  const winnerSide: Side | null = room?.winner_id ? (room.winner_id === room.host_id ? "host" : "guest") : null;
  const turnName = turnSide ? (turnSide === "host" ? room?.host_name : room?.guest_name) : null;

  let status = "";
  if (!room) status = "Loading…";
  else if (room.status === "waiting") status = side === "host" ? "Waiting for a challenger…" : "Open seat: join the fight!";
  else if (room.status === "playing") status = shooting ? "Flying…" : myTurn ? "Your turn: grab your pen, pull back, let go" : `${turnName}'s turn`;
  else status = winnerSide === side ? "You win! 🏆" : side ? "Knocked off the desk 💀" : `${winnerName} wins!`;

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 p-3 sm:p-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <button onClick={leave} className="text-sm text-zinc-400 hover:text-white">
          ← Lobby
        </button>
        <div className="flex items-center gap-3 text-sm text-zinc-400">
          {room && (
            <span>
              Room <span className="font-mono tracking-widest text-white">{room.code}</span>
            </span>
          )}
          <span>👀 {watching} watching</span>
          {room && <span>Shots: {room.shots}</span>}
        </div>
      </div>

      <div className="mb-3 flex items-center justify-center gap-4 text-xl font-bold sm:text-2xl">
        <span style={{ color: COLORS.host.body }} className={turnSide === "host" ? "underline decoration-4 underline-offset-8" : ""}>
          {room?.host_name ?? "…"}
        </span>
        <span className="text-zinc-600">vs</span>
        <span style={{ color: COLORS.guest.body }} className={turnSide === "guest" ? "underline decoration-4 underline-offset-8" : ""}>
          {room?.guest_name ?? "???"}
        </span>
      </div>

      <div ref={boxRef} className="relative w-full overflow-hidden rounded-2xl shadow-2xl shadow-black/60">
        <canvas
          ref={canvasRef}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => (aim.current = null)}
          className={`block w-full touch-none select-none ${myTurn ? "cursor-grab" : ""}`}
          style={{ aspectRatio: `${TABLE.w} / ${TABLE.h}` }}
        />
        {room?.status === "finished" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/55 backdrop-blur-[2px]">
            <p className="text-4xl font-black sm:text-6xl" style={{ color: winnerSide ? COLORS[winnerSide].body : "#fff" }}>
              {winnerName} wins!
            </p>
            {side ? (
              <button onClick={rematch} className="rounded-xl bg-white px-6 py-3 font-bold text-black hover:bg-zinc-200">
                Rematch
              </button>
            ) : (
              <p className="text-zinc-300">Waiting for a rematch…</p>
            )}
          </div>
        )}
        {room?.status === "waiting" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/50 p-4 text-center">
            {side === "host" ? (
              <>
                <p className="text-zinc-300">Share this code or link:</p>
                <p className="font-mono text-5xl font-black tracking-[0.3em]">{room.code}</p>
                <button
                  onClick={() => navigator.clipboard.writeText(window.location.href).then(() => setMsg("Link copied!"))}
                  className="rounded-lg border border-zinc-600 px-4 py-2 text-sm hover:bg-zinc-900"
                >
                  Copy invite link
                </button>
              </>
            ) : hasName ? (
              <button
                onClick={join}
                className="rounded-xl bg-gradient-to-r from-sky-500 to-pink-500 px-8 py-4 text-xl font-black text-white shadow-lg"
              >
                Fight {room.host_name}!
              </button>
            ) : (
              <form
                className="flex flex-wrap items-center justify-center gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  await saveName(draftName);
                }}
              >
                <input
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  maxLength={20}
                  placeholder="Your fighter name"
                  className="rounded-lg border border-zinc-600 bg-black/60 px-3 py-2"
                />
                <button className="rounded-lg bg-white px-4 py-2 font-semibold text-black">Save</button>
              </form>
            )}
          </div>
        )}
      </div>

      <p className={`mt-4 text-center text-lg font-semibold ${myTurn ? "text-emerald-300" : "text-zinc-300"}`}>{status}</p>
      {(msg || playerError) && <p className="mt-2 text-center text-sm text-amber-300">{msg ?? playerError}</p>}
      <p className="mt-4 text-center text-xs text-zinc-500">
        Rules: take turns flicking. Knock the other pen off the desk to win, but if yours falls off, you lose. You&apos;re{" "}
        {side ? <b style={{ color: COLORS[side].body }}>{name}</b> : "spectating"}.
      </p>
    </main>
  );
}
