import Link from "next/link";
import { Brand } from "@/components/brand";
import { EmptyState } from "@/components/page-states";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main id="main" className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-8 px-4 py-12">
      <Brand />
      <EmptyState
        title="That page doesn't exist"
        action={
          <Button asChild>
            <Link href="/">Go to the home page</Link>
          </Button>
        }
      />
    </main>
  );
}
