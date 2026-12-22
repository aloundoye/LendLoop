import Link from "next/link";
import { cn } from "@/lib/utils";

/** Two interlocking rings: something goes out and comes back. */
function LoopMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 20" aria-hidden="true" className={cn("h-5 w-8", className)}>
      <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="3" />
      <circle cx="22" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="3" opacity="0.55" />
    </svg>
  );
}

export function Brand({ href = "/", className }: { href?: string; className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex items-center gap-2 rounded-md font-heading text-lg font-semibold tracking-tight text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        className,
      )}
    >
      <LoopMark className="text-primary" />
      LendLoop
    </Link>
  );
}
