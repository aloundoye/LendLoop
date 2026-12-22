import { ShieldCheck } from "lucide-react";

/** Reputation marker set by administrators. Grants no permissions. */
export function TrustedBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
      <ShieldCheck aria-hidden="true" className="size-3.5" strokeWidth={2} />
      Trusted lender
    </span>
  );
}
