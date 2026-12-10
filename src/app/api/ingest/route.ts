import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ingest, projectFromKey, type IngestPayload } from "@/lib/registry";

/**
 * Any harness → registry. Header `x-ingest-key: <project key>`, body: IngestPayload (or an array of them).
 * curl -X POST localhost:3000/api/ingest -H "x-ingest-key: $KEY" -H 'content-type: application/json' \
 *   -d '{"harness":"codex","session_id":"abc","kind":"edit","summary":"edit cart","files":["src/cart.ts"]}'
 */
export async function POST(req: Request) {
  const db = createAdminClient();
  const project = await projectFromKey(db, req.headers.get("x-ingest-key"));
  if (!project) return NextResponse.json({ error: "bad or missing x-ingest-key" }, { status: 401 });

  const body = (await req.json()) as IngestPayload | IngestPayload[];
  const items = Array.isArray(body) ? body : [body];
  try {
    const results = [];
    for (const item of items) results.push(await ingest(db, project.id, item));
    return NextResponse.json({ ok: true, results });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
