"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const NAME_KEY = "pen-fight-name";

export type PenMatch = {
  id: string;
  host_id: string;
  host_name: string;
  host_rating: number;
  guest_id: string;
  guest_name: string;
  guest_rating: number;
  status: "playing" | "finished";
  turn: string | null;
  state: import("./physics").PenState | null;
  winner_id: string | null;
  rating_delta: number | null;
  shots: number;
  updated_at: string;
};

/** Signs the visitor in as an anonymous guest and keeps their nickname in pen_players. */
export function usePlayer() {
  const [userId, setUserId] = useState<string | null>(null);
  const [name, setNameState] = useState("");
  const [hasName, setHasName] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const supabase = createClient();
    (async () => {
      let { data } = await supabase.auth.getSession();
      if (!data.session) {
        const res = await supabase.auth.signInAnonymously();
        if (res.error) {
          setError(`${res.error.message}. Enable Anonymous sign-ins in Supabase → Authentication → Providers.`);
          return;
        }
        ({ data } = await supabase.auth.getSession());
      }
      const uid = data.session!.user.id;
      setUserId(uid);
      const { data: row } = await supabase.from("pen_players").select("name").eq("id", uid).maybeSingle();
      const stored = row?.name ?? localStorage.getItem(NAME_KEY) ?? "";
      setNameState(stored);
      if (row?.name) setHasName(true);
      else if (stored) {
        const { error } = await supabase.rpc("pen_set_name", { p_name: stored });
        if (!error) setHasName(true);
      }
    })();
  }, []);

  const saveName = useCallback(async (n: string) => {
    const clean = n.trim().slice(0, 20);
    if (!clean) return false;
    const { error } = await createClient().rpc("pen_set_name", { p_name: clean });
    if (error) {
      setError(error.message);
      return false;
    }
    localStorage.setItem(NAME_KEY, clean);
    setNameState(clean);
    setHasName(true);
    return true;
  }, []);

  return { userId, name, hasName, saveName, error };
}
