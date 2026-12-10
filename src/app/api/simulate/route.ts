import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ingest, type IngestPayload } from "@/lib/registry";

export const maxDuration = 120;

type Agent = Pick<IngestPayload, "harness" | "session_id" | "ticket" | "title" | "branch" | "worktree" | "flow">;
const A = (harness: string, n: number, title: string, branch: string): Agent => ({
  harness, session_id: `sim-${n}`, ticket: `SHOP-${n}`, title, branch,
  worktree: `~/acme-shop/.worktrees/shop-${n}`, flow: "Ship a ticket",
});
const coupons = A("claude-code", 101, "Coupon codes at checkout", "feat/shop-101-coupons");
const orders = A("codex", 102, "Order history page", "feat/shop-102-orders");
const webhooks = A("cursor", 103, "Stripe webhook retries", "fix/shop-103-webhooks");
const inventory = A("claude-code", 104, "Low-stock alerts", "feat/shop-104-inventory");
const darkmode = A("opencode", 105, "Dark mode", "feat/shop-105-dark-mode");

type Ev = Omit<IngestPayload, keyof Agent>;
type Beat = [Agent, Ev] | ["dream"] | ["recall", Agent, string];
const step = (s: string): Ev => ({ kind: "step", summary: `→ ${s}`, payload: { step: s } });

const SCRIPT: Beat[] = [
  [coupons, { kind: "start", summary: "Session started: coupon codes" }],
  [orders, { kind: "start", summary: "Session started: order history" }],
  [webhooks, { kind: "start", summary: "Session started: webhook retries" }],
  [inventory, { kind: "start", summary: "Session started: low-stock alerts" }],
  [darkmode, { kind: "start", summary: "Session started: dark mode" }],
  [coupons, step("plan")], [orders, step("plan")], [webhooks, step("code")], [darkmode, step("code")],
  [darkmode, { kind: "edit", summary: "Add theme tokens", files: ["src/app/globals.css"] }],
  [coupons, step("code")],
  [coupons, { kind: "edit", summary: "Apply coupon discount in cart totals", files: ["src/lib/cart.ts"] }],
  [webhooks, { kind: "edit", summary: "Retry failed webhook deliveries", files: ["src/app/api/stripe/webhook/route.ts"] }],
  [orders, step("code")],
  [orders, { kind: "edit", summary: "Orders list page", files: ["src/app/orders/page.tsx"] }],
  [webhooks, { kind: "test", summary: "npm test webhook", ok: false, files: ["src/app/api/stripe/webhook/route.ts"] }],
  [webhooks, { kind: "error", summary: "Stripe signature verification failed in webhook tests",
    detail: "constructEvent() got a parsed JSON body; Stripe needs the raw request body", files: ["src/app/api/stripe/webhook/route.ts"] }],
  [inventory, step("migrate")],
  [coupons, step("migrate")],
  [coupons, { kind: "migration", summary: "Create coupons table", files: ["supabase/migrations/20261210120000_coupons.sql"] }],
  [inventory, { kind: "migration", summary: "Add stock_threshold to products", files: ["supabase/migrations/20261210120000_inventory.sql"] }],
  [darkmode, { kind: "edit", summary: "Theme toggle in header", files: ["src/components/header.tsx"] }],
  [webhooks, { kind: "fix", summary: "Read raw body with await req.text() before stripe.webhooks.constructEvent()",
    files: ["src/app/api/stripe/webhook/route.ts"] }],
  [webhooks, step("test")],
  [webhooks, { kind: "test", summary: "npm test webhook: 14 passed", ok: true }],
  [orders, { kind: "edit", summary: "Show applied discount per order", files: ["src/lib/cart.ts", "src/app/orders/page.tsx"] }],
  ["dream"],
  [darkmode, step("test")],
  [darkmode, { kind: "test", summary: "npm test: 88 passed", ok: true }],
  ["recall", orders, "add a Stripe webhook for refunds on order history"],
  [orders, { kind: "edit", summary: "Refund webhook using raw body (lesson from SHOP-103)", files: ["src/app/api/stripe/refund/route.ts"] }],
  [orders, step("test")],
  [orders, { kind: "test", summary: "npm test orders: 21 passed", ok: true }],
  [webhooks, step("review")],
  [webhooks, { kind: "pr", summary: "PR #412 opened: Stripe webhook retries", payload: { url: "https://github.com/acme/shop/pull/412" } }],
  [darkmode, step("review")],
  [darkmode, { kind: "pr", summary: "PR #413 opened: Dark mode", payload: { url: "https://github.com/acme/shop/pull/413" } }],
  [inventory, { kind: "test", summary: "npm test: migration order check failed", ok: false }],
  [inventory, { kind: "error", summary: "Migration timestamp collides with 20261210120000_coupons.sql",
    detail: "Two worktrees generated the same migration timestamp; db push rejects duplicate versions", files: ["supabase/migrations/20261210120000_inventory.sql"] }],
  [inventory, { kind: "fix", summary: "Renamed migration to 20261210120500_inventory.sql and rebased on SHOP-101", files: ["supabase/migrations/20261210120500_inventory.sql"] }],
  [inventory, { kind: "test", summary: "npm test: 90 passed", ok: true }],
  ["dream"],
  [coupons, step("test")],
  [coupons, { kind: "test", summary: "npm test coupons: 17 passed", ok: true }],
  [coupons, step("review")],
  [coupons, { kind: "pr", summary: "PR #414 opened: Coupon codes", payload: { url: "https://github.com/acme/shop/pull/414" } }],
];

export async function POST(req: Request) {
  const { speed = 900 } = (await req.json().catch(() => ({}))) as { speed?: number };
  const db = createAdminClient();
  const { data: project } = await db.from("projects").select("id").order("created_at").limit(1).single();
  if (!project) return NextResponse.json({ error: "no project: run the SQL migration first" }, { status: 400 });

  // fresh run: clear previous simulated sessions (cascades to their events + conflicts) and orphaned lessons
  await db.from("sessions").delete().eq("project_id", project.id).like("external_id", "sim-%");
  await db.from("learnings").delete().eq("project_id", project.id).is("source_event", null);

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  for (const beat of SCRIPT) {
    if (beat[0] === "dream") {
      await db.rpc("dream", { p_project: project.id });
    } else if (beat[0] === "recall") {
      const [, agent, q] = beat;
      const { data: me } = await db.from("sessions").select("id").eq("project_id", project.id)
        .eq("harness", agent.harness).eq("external_id", agent.session_id).single();
      const { data: lessons } = await db.rpc("recall", { p_project: project.id, p_query: q, p_exclude_session: me?.id, p_limit: 3 });
      const n = (lessons ?? []).length;
      await ingest(db, project.id, {
        ...agent, kind: "note",
        summary: n ? `🧠 Recalled ${n} lesson(s) from other agents before starting` : "Recall: nothing relevant yet",
        detail: (lessons ?? []).map((l: { title: string; lesson: string }) => `${l.title}: ${l.lesson}`).join("\n"),
      });
    } else {
      const [agent, ev] = beat;
      await ingest(db, project.id, { ...agent, ...ev });
    }
    await wait(Math.max(100, Math.min(speed, 3000)));
  }
  return NextResponse.json({ ok: true, beats: SCRIPT.length });
}
