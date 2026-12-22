"use client";

import { usePaginatedQuery } from "convex/react";
import { Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS, CONDITION_LABELS, TOOL_CATEGORIES, type ToolCategory } from "@/convex/domain/tools";
import type { FunctionReturnType } from "convex/server";
import { CategoryIcon } from "@/components/category-icon";
import { EmptyState, ListSkeleton, LoadingRegion, PageHeader } from "@/components/page-states";
import { TrustedBadge } from "@/components/trusted-badge";
import { Button } from "@/components/ui/button";
import { PendingRequestNote, RequestDialog } from "@/features/explore/request-dialog";
import { formatRange, todayUtc } from "@/lib/format";
import { cn } from "@/lib/utils";

type ExploreItem = FunctionReturnType<typeof api.tools.explore>["page"][number];

export function ExplorePage() {
  const [today] = useState(todayUtc);
  const [category, setCategory] = useState<ToolCategory | undefined>(undefined);
  const { results, status, loadMore } = usePaginatedQuery(
    api.tools.explore,
    { today, ...(category ? { category } : {}) },
    { initialNumItems: 12 },
  );

  return (
    <>
      <PageHeader title="Explore tools" description="Everything your neighbors are lending right now." />

      <div role="group" aria-label="Filter by category" className="-mx-1 mb-6 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
        <FilterChip pressed={category === undefined} onClick={() => setCategory(undefined)}>
          All
        </FilterChip>
        {TOOL_CATEGORIES.map((value) => (
          <FilterChip key={value} pressed={category === value} onClick={() => setCategory(value)}>
            <CategoryIcon category={value} />
            {CATEGORY_LABELS[value]}
          </FilterChip>
        ))}
      </div>

      {status === "LoadingFirstPage" ? (
        <LoadingRegion label="Loading tools">
          <ListSkeleton rows={4} />
        </LoadingRegion>
      ) : results.length === 0 ? (
        category ? (
          <EmptyState
            icon={<Search aria-hidden="true" className="size-6" />}
            title={`No ${CATEGORY_LABELS[category].toLowerCase()} listed yet`}
            action={
              <Button variant="outline" onClick={() => setCategory(undefined)}>
                Show all categories
              </Button>
            }
          />
        ) : (
          <EmptyState
            title="Nobody has listed a tool yet"
            action={
              <Button asChild>
                <Link href="/listings">List the first one</Link>
              </Button>
            }
          >
            Start the loop: share something you don&apos;t use every day.
          </EmptyState>
        )
      ) : (
        <>
          <ul className="grid gap-4 md:grid-cols-2">
            {results.map((tool) => (
              <ToolItem key={tool.id} tool={tool} today={today} />
            ))}
          </ul>
          {status !== "Exhausted" ? (
            <div className="mt-6 flex justify-center">
              <Button variant="outline" onClick={() => loadMore(12)} disabled={status === "LoadingMore"}>
                {status === "LoadingMore" ? "Loading…" : "Show more tools"}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}

function FilterChip({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        pressed
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card text-muted-foreground hover:border-input hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function Availability({ tool }: { tool: ExploreItem }) {
  if (tool.onLoanToday) {
    return <p className="text-sm text-status-pending">On loan right now</p>;
  }
  const next = tool.bookedRanges[0];
  return (
    <p className="text-sm text-status-active">
      Available today
      {next ? <span className="text-muted-foreground"> · next booked {formatRange(next).split(" · ")[0]}</span> : null}
    </p>
  );
}

function ToolItem({ tool, today }: { tool: ExploreItem; today: string }) {
  return (
    <li className="flex flex-col rounded-xl border border-border bg-card p-5">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <CategoryIcon category={tool.category} className="size-3.5" />
        {CATEGORY_LABELS[tool.category]}
        <span aria-hidden="true">·</span>
        <span>{CONDITION_LABELS[tool.condition]}</span>
      </p>
      <h2 className="mt-1.5 font-sans text-lg font-semibold tracking-normal">{tool.name}</h2>
      <p className="mt-1 line-clamp-3 text-sm leading-relaxed text-muted-foreground">{tool.description}</p>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-foreground">
          Lent by <span className="font-medium">{tool.isOwnTool ? "you" : tool.owner.displayName}</span>
        </span>
        {tool.owner.isTrustedLender ? <TrustedBadge /> : null}
      </div>

      <div className="mt-auto flex flex-wrap items-end justify-between gap-3 pt-5">
        <Availability tool={tool} />
        {tool.isOwnTool ? (
          <Button asChild variant="outline">
            <Link href="/listings">Manage listing</Link>
          </Button>
        ) : tool.viewerHasPendingRequest ? (
          <PendingRequestNote />
        ) : (
          <RequestDialog
            today={today}
            tool={{ id: tool.id, name: tool.name, ownerName: tool.owner.displayName, bookedRanges: tool.bookedRanges }}
          />
        )}
      </div>
    </li>
  );
}
