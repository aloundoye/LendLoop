"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Pencil, Plus, Trash } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { isOverdue } from "@/convex/domain/loanStateMachine";
import { CATEGORY_LABELS, CONDITION_LABELS, LIMITS } from "@/convex/domain/tools";
import { CategoryIcon } from "@/components/category-icon";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState, ListSkeleton, LoadingRegion, PageHeader } from "@/components/page-states";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { ListingFormDialog } from "@/features/listings/listing-form-dialog";
import { formatRange, timeAgo, todayUtc } from "@/lib/format";

type Listing = FunctionReturnType<typeof api.tools.myListings>[number];

export function MyListingsPage() {
  const listings = useQuery(api.tools.myListings);
  const [today] = useState(todayUtc);
  const atLimit = listings !== undefined && listings.length >= LIMITS.maxActiveListingsPerUser;

  const addButton = (
    <ListingFormDialog
      trigger={
        <Button disabled={atLimit}>
          <Plus aria-hidden="true" />
          List a tool
        </Button>
      }
    />
  );

  return (
    <>
      <PageHeader
        title="My listings"
        description={
          atLimit
            ? `You've reached the limit of ${LIMITS.maxActiveListingsPerUser} active listings. Remove one to add another.`
            : "Tools you're lending to the neighborhood."
        }
        action={listings && listings.length > 0 ? addButton : undefined}
      />
      {listings === undefined ? (
        <LoadingRegion label="Loading your listings">
          <ListSkeleton />
        </LoadingRegion>
      ) : listings.length === 0 ? (
        <EmptyState title="You haven't listed anything yet" action={addButton}>
          A ladder, a pressure washer, a stand mixer: anything you&apos;d lend a neighbor. You approve every request.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {listings.map((listing) => (
            <ListingRow key={listing.id} listing={listing} today={today} />
          ))}
        </ul>
      )}
    </>
  );
}

function ListingRow({ listing, today }: { listing: Listing; today: string }) {
  const deleteTool = useMutation(api.tools.deleteTool);
  const hasActiveLoan = listing.approvedLoans.length > 0;
  const current = listing.approvedLoans.find((loan) => loan.startDate <= today);

  return (
    <li className="grid gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <CategoryIcon category={listing.category} className="size-3.5" />
          {CATEGORY_LABELS[listing.category]}
          <span aria-hidden="true">·</span>
          {CONDITION_LABELS[listing.condition]}
        </p>
        <h2 className="mt-1 font-sans text-base font-semibold tracking-normal">{listing.name}</h2>
        <p className="mt-1 line-clamp-2 max-w-prose text-sm text-muted-foreground">{listing.description}</p>

        <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">Status</dt>
            <dd className={current ? "text-status-pending" : "text-status-active"}>
              {current ? `With ${current.borrowerName}` : "Available"}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">Requests</dt>
            <dd>
              {listing.pendingRequestCount > 0 ? (
                <Link href="/incoming" className="font-medium text-primary underline underline-offset-4">
                  {listing.pendingRequestCount} waiting for you
                </Link>
              ) : (
                "None waiting"
              )}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">Updated</dt>
            <dd>{timeAgo(listing.updatedAt)}</dd>
          </div>
        </dl>

        {listing.approvedLoans.length > 0 ? (
          <div className="mt-3">
            <p className="text-xs font-medium text-muted-foreground">Booked</p>
            <ul className="tabular mt-1 space-y-1 text-sm">
              {listing.approvedLoans.map((loan) => (
                <li key={loan.loanId} className="flex flex-wrap items-center gap-2">
                  <span>{formatRange(loan)}</span>
                  <span className="text-muted-foreground">· {loan.borrowerName}</span>
                  {isOverdue({ status: "approved", endDate: loan.endDate }, today) ? (
                    <StatusBadge state="overdue" />
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      <div className="flex items-start gap-2 sm:flex-col sm:items-end">
        <ListingFormDialog
          tool={listing}
          trigger={
            <Button variant="outline">
              <Pencil aria-hidden="true" />
              Edit
            </Button>
          }
        />
        <ConfirmDialog
          trigger={
            <Button variant="ghost" className="text-muted-foreground hover:text-destructive">
              <Trash aria-hidden="true" />
              Remove
            </Button>
          }
          title={`Remove ${listing.name}?`}
          destructive
          confirmDisabled={hasActiveLoan}
          confirmLabel="Remove listing"
          cancelLabel="Keep listing"
          successMessage={`${listing.name} was removed`}
          onConfirm={() => deleteTool({ toolId: listing.id })}
          description={
            hasActiveLoan ? (
              <p>
                This tool is booked by {listing.approvedLoans[0]?.borrowerName}. You can remove it after you mark that
                loan returned in{" "}
                <Link href="/incoming" className="font-medium text-primary underline underline-offset-4">
                  Incoming
                </Link>
                .
              </p>
            ) : (
              <>
                <p>It disappears from Explore immediately.</p>
                {listing.pendingRequestCount > 0 ? (
                  <p>
                    {listing.pendingRequestCount === 1
                      ? "The 1 pending request will be declined"
                      : `The ${listing.pendingRequestCount} pending requests will be declined`}{" "}
                    and the borrowers notified.
                  </p>
                ) : null}
                <p>Past loans stay in everyone&apos;s history.</p>
              </>
            )
          }
        />
      </div>
    </li>
  );
}
