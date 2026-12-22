"use client";

import { EmptyState } from "@/components/page-states";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/format";

/**
 * A query failed (network, or the backend refused it). Says so instead of
 * showing an empty list, and offers a retry. Only messages the backend
 * deliberately exposed (ConvexError) are shown; anything else is generic.
 */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <EmptyState
      title="This page couldn't load"
      action={<Button onClick={() => retry()}>Try again</Button>}
    >
      {errorMessage(error)}
    </EmptyState>
  );
}
