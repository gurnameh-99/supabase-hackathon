import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

/** POST { project_id, name, steps: "plan, code, test, review" } → new flow. */
export async function POST(req: Request) {
  const { project_id, name, steps, description } = (await req.json()) as {
    project_id: string; name: string; steps: string; description?: string;
  };
  const parsed = String(steps ?? "").split(/[,→>]+/).map((s) => s.trim()).filter(Boolean)
    .map((label) => ({ id: label.toLowerCase().replace(/[^a-z0-9]+/g, "-"), label }));
  if (!name || !parsed.length) return NextResponse.json({ error: "name and steps required" }, { status: 400 });
  const db = createAdminClient();
  const { data, error } = await db.from("flows").insert({ project_id, name, description, steps: parsed }).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}
