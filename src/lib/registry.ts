import type { SupabaseClient } from "@supabase/supabase-js";

export const EVENT_KINDS = [
  "start", "prompt", "tool", "edit", "command", "test", "migration", "error", "fix", "pr", "step", "note", "stop",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export type Project = { id: string; name: string; repo: string | null; created_at: string };
export type FlowStep = { id: string; label: string; gate?: string };
export type Flow = { id: string; project_id: string; name: string; description: string | null; steps: FlowStep[] };
export type Session = {
  id: string; project_id: string; harness: string; external_id: string; ticket: string | null; title: string | null;
  branch: string | null; worktree: string | null; flow_id: string | null; current_step: string | null;
  status: "running" | "waiting" | "blocked" | "review" | "done" | "failed";
  pr_url: string | null; pr_summary: string | null; started_at: string; last_seen_at: string;
};
export type AgentEvent = {
  id: number; project_id: string; session_id: string; kind: EventKind; summary: string; detail: string | null;
  files: string[]; ok: boolean | null; payload: Record<string, unknown>; created_at: string;
};
export type Conflict = {
  id: number; project_id: string; resource: string; kind: "file" | "migration"; severity: "warn" | "critical";
  session_a: string; session_b: string; resolved: boolean; created_at: string;
};
export type Learning = {
  id: number; project_id: string; source_session: string | null; title: string; lesson: string; files: string[];
  recalls: number; created_at: string;
};

/** What any harness POSTs to /api/ingest. Only harness, session_id, kind and summary are required. */
export type IngestPayload = {
  harness: string;
  session_id: string;
  kind: EventKind;
  summary: string;
  detail?: string;
  files?: string[];
  ok?: boolean;
  payload?: Record<string, unknown>;
  ticket?: string;
  title?: string;
  branch?: string;
  worktree?: string;
  flow?: string; // flow name
};

export async function projectFromKey(db: SupabaseClient, key: string | null) {
  if (!key) return null;
  const { data } = await db.from("projects").select("id, name").eq("ingest_key", key).maybeSingle();
  return data as { id: string; name: string } | null;
}

/** Upsert the session, then append the event. The DB trigger handles status + conflict detection. */
export async function ingest(db: SupabaseClient, projectId: string, p: IngestPayload) {
  if (!p.harness || !p.session_id || !p.summary || !EVENT_KINDS.includes(p.kind)) {
    throw new Error("harness, session_id, summary and a valid kind are required");
  }
  let flowId: string | undefined;
  if (p.flow) {
    const { data } = await db.from("flows").select("id").eq("project_id", projectId).eq("name", p.flow).maybeSingle();
    flowId = data?.id;
  }
  const sessionPatch = Object.fromEntries(
    Object.entries({ ticket: p.ticket, title: p.title, branch: p.branch, worktree: p.worktree, flow_id: flowId })
      .filter(([, v]) => v !== undefined && v !== null && v !== ""),
  );
  const { data: session, error: sErr } = await db
    .from("sessions")
    .upsert(
      { project_id: projectId, harness: p.harness, external_id: p.session_id, ...sessionPatch },
      { onConflict: "project_id,harness,external_id" },
    )
    .select("id")
    .single();
  if (sErr) throw sErr;

  const { data: event, error: eErr } = await db
    .from("events")
    .insert({
      project_id: projectId,
      session_id: session.id,
      kind: p.kind,
      summary: p.summary.slice(0, 500),
      detail: p.detail?.slice(0, 4000) ?? null,
      files: (p.files ?? []).slice(0, 50),
      ok: p.ok ?? null,
      payload: p.payload ?? {},
    })
    .select("id")
    .single();
  if (eErr) throw eErr;
  return { session_id: session.id as string, event_id: event.id as number };
}
