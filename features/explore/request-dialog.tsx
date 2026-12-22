"use client";

import { useMutation } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  MAX_ADVANCE_DAYS,
  MAX_LOAN_DAYS,
  addDays,
  checkRequestedRange,
  loanLengthDays,
  rangesOverlap,
  type DateRange,
  type IsoDate,
} from "@/convex/domain/dates";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage, formatRange } from "@/lib/format";

export function RequestDialog({
  tool,
  today,
}: {
  tool: { id: Id<"tools">; name: string; ownerName: string; bookedRanges: DateRange[] };
  today: IsoDate;
}) {
  const requestLoan = useMutation(api.loans.requestLoan);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [startDate, setStartDate] = useState<IsoDate>(today);
  const [endDate, setEndDate] = useState<IsoDate>(addDays(today, 2));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const errorId = useId();

  const range = { startDate, endDate };
  const check = startDate && endDate ? checkRequestedRange(range, today) : null;
  const clash = check?.ok ? tool.bookedRanges.find((booked) => rangesOverlap(booked, range)) : undefined;

  function reset() {
    setStartDate(today);
    setEndDate(addDays(today, 2));
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (!check?.ok) {
      setError(check && !check.ok ? check.message : "Choose a start and end date.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      await requestLoan({ toolId: tool.id, startDate, endDate });
      setOpen(false);
      reset();
      toast.success(`Request sent to ${tool.ownerName}`, {
        description: "You'll see their answer under My requests.",
        action: { label: "View", onClick: () => router.push("/requests") },
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  const describedBy = error ? errorId : undefined;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        {/* Secondary on the browse grid; the dialog's "Send request" is the commitment. */}
        <Button variant="outline">Request to borrow</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>Borrow {tool.name}</DialogTitle>
            <DialogDescription>
              {tool.ownerName} will approve or decline. Dates are whole days, up to {MAX_LOAN_DAYS} days, starting
              within the next {MAX_ADVANCE_DAYS} days.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-4 py-5">
            <div className="space-y-1.5">
              <Label htmlFor={`${errorId}-start`}>Pick up</Label>
              <Input
                id={`${errorId}-start`}
                type="date"
                required
                value={startDate}
                min={today}
                max={addDays(today, MAX_ADVANCE_DAYS)}
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy}
                onChange={(e) => {
                  const next = e.target.value;
                  setStartDate(next);
                  if (next && endDate && endDate < next) setEndDate(next);
                  setError(null);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${errorId}-end`}>Return by</Label>
              <Input
                id={`${errorId}-end`}
                type="date"
                required
                value={endDate}
                min={startDate || today}
                max={startDate ? addDays(startDate, MAX_LOAN_DAYS - 1) : undefined}
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setError(null);
                }}
              />
            </div>
            <p className="tabular col-span-2 -mt-1 text-sm text-muted-foreground" aria-live="polite">
              {check?.ok ? `${loanLengthDays(range)} ${loanLengthDays(range) === 1 ? "day" : "days"}, return by the end of the last day` : null}
            </p>
          </div>

          {tool.bookedRanges.length > 0 ? (
            <div className="mb-4 rounded-lg bg-muted px-3 py-2.5 text-sm">
              <p className="font-medium text-foreground">Already booked</p>
              <ul className="tabular mt-1 space-y-0.5 text-muted-foreground">
                {tool.bookedRanges.map((booked) => (
                  <li key={`${booked.startDate}-${booked.endDate}`}>{formatRange(booked)}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {clash && !error ? (
            <p className="mb-4 text-sm text-status-pending">
              Those dates overlap a booking ({formatRange(clash)}). You can still ask, but the lender can only approve
              dates that are free.
            </p>
          ) : null}

          {error ? (
            <p id={errorId} role="alert" className="mb-4 rounded-lg bg-status-overdue-soft px-3 py-2 text-sm text-status-overdue">
              {error}
            </p>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending} aria-busy={pending}>
              {pending ? "Sending…" : "Send request"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PendingRequestNote() {
  return (
    <p className="text-sm text-muted-foreground">
      You&apos;ve asked for this.{" "}
      <Link href="/requests" className="font-medium text-primary underline underline-offset-4">
        View request
      </Link>
    </p>
  );
}
