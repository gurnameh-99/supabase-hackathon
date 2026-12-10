import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

/** Trigger a dream cycle now (Supabase Cron also runs public.dream() every 5 minutes). */
export async function POST() {
  const db = createAdminClient();
  const { data, error } = await db.rpc("dream", { p_project: null });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ learned: data });
}
