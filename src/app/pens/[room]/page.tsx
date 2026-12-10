import type { Metadata } from "next";
import { Suspense } from "react";
import Room from "./room";

export const metadata: Metadata = { title: "Pen Fight · Room" };

export default function Page() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-zinc-500">Loading room…</p>}>
      <Room />
    </Suspense>
  );
}
