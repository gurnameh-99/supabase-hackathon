import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { summarizePR } from "@/lib/ai";
import type { AgentEvent, Learning, Session } from "@/lib/registry";

/** POST { session_id } → AI review summary for that session's PR, saved on the session row. */
export async function POST(req: Request) {
  const { session_id } = (await req.json()) as { session_id: string };
  const db = createAdminClient();
  const { data: session } = await db.from("sessions").select("*").eq("id", session_id).single();
  if (!session) return NextResponse.json({ error: "session not found" }, { status: 404 });

  const { data: events } = await db.from("events").select("*").eq("session_id", session_id).order("id").limit(300);
  const files = [...new Set((events ?? []).flatMap((e: AgentEvent) => e.files))];
  const { data: related } = files.length
    ? await db.from("learnings").select("*").eq("project_id", session.project_id).overlaps("files", files).neq("source_session", session_id).limit(5)
    : { data: [] };

  try {
    const summary = await summarizePR(session as Session, (events ?? []) as AgentEvent[], (related ?? []) as Learning[]);
    await db.from("sessions").update({ pr_summary: summary }).eq("id", session_id);
    return NextResponse.json({ summary });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
