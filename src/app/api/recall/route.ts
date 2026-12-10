import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { projectFromKey } from "@/lib/registry";

/**
 * Agents ask the hive mind before working: POST { q, harness?, session_id? } with x-ingest-key.
 * Returns lessons other sessions learned, plus a ready-to-inject `context` string for prompt hooks.
 */
export async function POST(req: Request) {
  const db = createAdminClient();
  const project = await projectFromKey(db, req.headers.get("x-ingest-key"));
  if (!project) return NextResponse.json({ error: "bad or missing x-ingest-key" }, { status: 401 });

  const { q, harness, session_id } = (await req.json()) as { q: string; harness?: string; session_id?: string };
  let exclude: string | null = null;
  if (harness && session_id) {
    const { data } = await db.from("sessions").select("id")
      .eq("project_id", project.id).eq("harness", harness).eq("external_id", session_id).maybeSingle();
    exclude = data?.id ?? null;
  }
  const { data: lessons, error } = await db.rpc("recall", {
    p_project: project.id, p_query: q ?? "", p_exclude_session: exclude, p_limit: 5,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Live conflicts this session is part of right now, grouped by resource with the other agents' tickets
  let conflicts: { resource: string; severity: string; with: string[] }[] = [];
  if (exclude) {
    const { data } = await db.from("conflicts").select("resource, severity, session_a, session_b")
      .eq("resolved", false).or(`session_a.eq.${exclude},session_b.eq.${exclude}`);
    const others = [...new Set((data ?? []).map((c) => (c.session_a === exclude ? c.session_b : c.session_a)))];
    const { data: sess } = others.length ? await db.from("sessions").select("id, ticket, branch").in("id", others) : { data: [] };
    const name = new Map((sess ?? []).map((x) => [x.id, x.ticket ?? x.branch ?? "another agent"]));
    const byRes = new Map<string, { resource: string; severity: string; with: string[] }>();
    for (const c of data ?? []) {
      const other = name.get(c.session_a === exclude ? c.session_b : c.session_a) ?? "another agent";
      const cur = byRes.get(c.resource) ?? { resource: c.resource, severity: c.severity, with: [] as string[] };
      if (c.severity === "critical") cur.severity = "critical";
      if (!cur.with.includes(other)) cur.with.push(other);
      byRes.set(c.resource, cur);
    }
    conflicts = [...byRes.values()];
  }

  const lines: string[] = [];
  if (lessons?.length) {
    lines.push(`Lessons from other agents working on ${project.name} (shared registry):`);
    for (const l of lessons as { title: string; lesson: string }[]) lines.push(`- ${l.title}: ${l.lesson.replace(/\n/g, " ")}`);
  }
  if (conflicts.length) {
    lines.push(`Heads up, live conflicts with parallel agents: ${conflicts.map((c) => `${c.resource} (${c.severity}, also touched by ${c.with.join(", ")})`).join("; ")}. Coordinate before touching these.`);
  }
  return NextResponse.json({ lessons, conflicts, context: lines.join("\n") });
}
