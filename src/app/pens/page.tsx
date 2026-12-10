import type { Metadata } from "next";
import { Suspense } from "react";
import Lobby from "./lobby";

export const metadata: Metadata = { title: "Pen Fight", description: "Flick your pen. Knock theirs off the desk." };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Lobby />
    </Suspense>
  );
}
