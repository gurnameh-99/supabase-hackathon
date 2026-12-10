"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { usePlayer, type PenMatch } from "@/lib/pens/player";

/** chess.com-style matchmaking: join the queue, get paired with whoever else is searching. */
export default function FindMatch() {
  const router = useRouter();
  const { userId, name, hasName, saveName, error } = usePlayer();
  const [draft, setDraft] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [online, setOnline] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const found = useRef(false);

  // Presence: how many people are on the play screen right now
  useEffect(() => {
    if (!userId) return;
    const sb = createClient();
    const ch = sb
      .channel("pen-online", { config: { presence: { key: userId } } })
      .on("presence", { event: "sync" }, () => setOnline(Object.keys(ch.presenceState()).length))
      .subscribe((s) => s === "SUBSCRIBED" && ch.track({ at: Date.now() }));
    return () => {
      sb.removeChannel(ch);
    };
  }, [userId]);

  // Poll the matchmaker every 2s while searching (doubles as the queue heartbeat)
  useEffect(() => {
    if (!searching) return;
    const sb = createClient();
    let stop = false;
    const tick = async () => {
      const { data, error } = await sb.rpc("pen_find_match");
      if (stop) return;
      if (error) {
        setMsg(error.message);
        setSearching(false);
        return;
      }
      const m = data as PenMatch | null;
      if (m?.id) {
        found.current = true;
        router.replace(`/play/${m.id}`);
      }
    };
    tick();
    const poll = setInterval(tick, 2000);
    const clock = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => {
      stop = true;
      clearInterval(poll);
      clearInterval(clock);
      if (!found.current) sb.rpc("pen_cancel_search");
    };
  }, [searching, router]);

  const draftName = draft ?? name;

  return (
    <main className="mc-dirt relative flex min-h-dvh flex-col items-center justify-center gap-6 p-6 font-pixel">
      <Link href="/" className="absolute left-4 top-4 text-2xl text-white [text-shadow:2px_2px_0_#000]">
        ◀ Title
      </Link>
      <h1 className="mc-title text-center text-2xl sm:text-4xl">Play online</h1>
      <p className="text-2xl text-zinc-200 [text-shadow:2px_2px_0_#000]">
        <span className="text-[#55ff55]">●</span> {online} on the play screen
      </p>

      <div className="mc-panel flex w-full max-w-md flex-col items-center gap-4 p-6">
        {error || msg ? <p className="text-center text-2xl text-[#ff5555]">{error ?? msg}</p> : null}

        {!searching ? (
          <>
            <label className="text-2xl text-zinc-300" htmlFor="nm">
              Your fighter name
            </label>
            <input
              id="nm"
              className="mc-input w-full text-center"
              value={draftName}
              maxLength={20}
              placeholder="Bic Lee"
              onChange={(e) => setDraft(e.target.value)}
            />
            <button
              className="mc-btn mc-btn-green w-full"
              disabled={!userId || !draftName.trim()}
              onClick={async () => {
                setMsg(null);
                if (draftName.trim() !== name || !hasName) {
                  if (!(await saveName(draftName))) return;
                }
                setSeconds(0);
                setSearching(true);
              }}
            >
              Find match
            </button>
          </>
        ) : (
          <>
            <div className="flex items-end gap-2" aria-hidden>
              {[0, 1, 2].map((i) => (
                <span key={i} className="mc-slot mc-float h-6 w-6" style={{ animationDelay: `${i * 0.2}s`, animationDuration: "0.9s" }} />
              ))}
            </div>
            <p className="text-3xl text-white">Searching for an opponent…</p>
            <p className="text-2xl text-zinc-400">{seconds}s</p>
            {seconds >= 10 && (
              <p className="text-center text-xl text-zinc-400">No one yet. Send a friend the site link, or warm up against the computer.</p>
            )}
            <button className="mc-btn w-full" onClick={() => setSearching(false)}>
              Cancel
            </button>
          </>
        )}
        <Link href="/play/computer" className="mc-btn w-full">
          Play vs computer
        </Link>
      </div>
    </main>
  );
}
