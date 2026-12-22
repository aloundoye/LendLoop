import { TriangleExclamationPoint, Ban, CircleCheck, Clock, PackageCheck, CircleX, type LucideIcon } from "lucide-react";
import type { LoanDisplayState } from "@/convex/domain/loanStateMachine";
import { cn } from "@/lib/utils";

const STATUS: Record<LoanDisplayState, { label: string; icon: LucideIcon; className: string }> = {
  pending: {
    label: "Pending",
    icon: Clock,
    className: "bg-status-pending-soft text-status-pending",
  },
  approved: {
    label: "Approved",
    icon: CircleCheck,
    className: "bg-status-active-soft text-status-active",
  },
  overdue: {
    label: "Overdue",
    icon: TriangleExclamationPoint,
    className: "bg-status-overdue-soft text-status-overdue",
  },
  returned: {
    label: "Returned",
    icon: PackageCheck,
    className: "bg-status-returned-soft text-status-returned",
  },
  declined: {
    label: "Declined",
    icon: CircleX,
    className: "bg-status-closed-soft text-status-closed",
  },
  cancelled: {
    label: "Cancelled",
    icon: Ban,
    className: "bg-status-closed-soft text-status-closed",
  },
};

/** Loan status as icon + word + color, so it reads the same without color. */
export function StatusBadge({ state, className }: { state: LoanDisplayState; className?: string }) {
  const { label, icon: Icon, className: tone } = STATUS[state];
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-medium",
        tone,
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5" strokeWidth={2} />
      {label}
    </span>
  );
}
