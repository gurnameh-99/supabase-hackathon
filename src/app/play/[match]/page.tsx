import { Suspense } from "react";
import Match from "./match";

export default function Page() {
  return (
    <Suspense fallback={<main className="h-dvh bg-[#0d0b14]" />}>
      <Match />
    </Suspense>
  );
}
