import type { Metadata } from "next";
export const metadata: Metadata = { title: "Hivemind · agent registry" };
import { Dashboard } from "@/components/dashboard";
import { hasSupabaseEnv } from "@/lib/supabase/env";
import { APP_NAME } from "@/components/theme";

export default function Home() {
  if (!hasSupabaseEnv) {
    return (
      <main className="mx-auto flex max-w-xl flex-1 flex-col justify-center gap-3 p-6">
        <h1 className="text-2xl font-bold">{APP_NAME}</h1>
        <p className="text-sm text-zinc-400">
          Missing Supabase env. Copy <code>.env.example</code> to <code>.env.local</code>, fill it in, and restart <code>npm run dev</code>.
        </p>
      </main>
    );
  }
  return <Dashboard />;
}
