"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS, TOOL_CATEGORIES, type ToolCategory } from "@/convex/domain/tools";
import { CategoryIcon } from "@/components/category-icon";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Read-only catalog for visitors. The query returns only names and
 * categories, so that is all this can show; details need a sign-in.
 */
export function PublicCatalog() {
  const tools = useQuery(api.tools.listPublicCatalog);

  if (tools === undefined) {
    return (
      <div role="status" aria-live="polite" className="grid gap-x-8 gap-y-6 sm:grid-cols-2">
        <span className="sr-only">Loading tools</span>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} aria-hidden="true" className="space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        ))}
      </div>
    );
  }

  if (tools.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border bg-card px-6 py-10 text-center text-sm text-muted-foreground">
        No tools listed yet. Sign in and be the first to lend one.
      </p>
    );
  }

  const byCategory = new Map<ToolCategory, string[]>();
  for (const tool of tools) {
    byCategory.set(tool.category, [...(byCategory.get(tool.category) ?? []), tool.name]);
  }
  const groups = TOOL_CATEGORIES.filter((category) => byCategory.has(category));

  return (
    <div className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
      {groups.map((category) => {
        const names = byCategory.get(category) ?? [];
        return (
          <section key={category} aria-labelledby={`cat-${category}`}>
            <h3
              id={`cat-${category}`}
              className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground"
            >
              <CategoryIcon category={category} className="text-primary" />
              {CATEGORY_LABELS[category]}
              <span className="tabular font-normal text-muted-foreground">{names.length}</span>
            </h3>
            <ul className="space-y-1 border-l border-border pl-4 text-sm text-muted-foreground">
              {names.map((name, i) => (
                <li key={`${name}-${i}`}>{name}</li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
