import Link from "next/link";
import { SIDE_COLORS } from "@/lib/pens/scene";
import type { Side } from "@/lib/pens/physics";

export function Hud({ left, right, score, turn }: { left: string; right: string; score: string; turn: Side | null }) {
  return (
    <div className="mc-panel z-10 flex items-center justify-between gap-3 px-3 py-2 text-2xl sm:px-6">
      <Link href="/" className="text-zinc-400 hover:text-white">
        ◀ Title
      </Link>
      <div className="flex items-center gap-3 sm:gap-5">
        <span style={{ color: SIDE_COLORS.host.css }} className={turn === "host" ? "underline decoration-4 underline-offset-4" : ""}>
          {left}
        </span>
        <span className="mc-slot px-2 text-xl text-black">{score}</span>
        <span style={{ color: SIDE_COLORS.guest.css }} className={turn === "guest" ? "underline decoration-4 underline-offset-4" : ""}>
          {right}
        </span>
      </div>
      <span className="w-16" />
    </div>
  );
}

export function Overlay({ children }: { children: React.ReactNode }) {
  return <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/60 p-6">{children}</div>;
}
