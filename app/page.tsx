import { Brand } from "@/components/brand";
import { HeaderAction, HeroActions } from "@/features/catalog/landing-actions";
import { PublicCatalog } from "@/features/catalog/public-catalog";

const STEPS = [
  {
    title: "List what's in your garage",
    body: "Add a tool with its condition and a short note. You decide who borrows it and when.",
  },
  {
    title: "Ask for the dates you need",
    body: "Pick a start and end day. The lender approves or declines, and you both get notified.",
  },
  {
    title: "Hand it back",
    body: "The lender marks it returned. If a loan runs late, LendLoop sends the borrower a reminder.",
  },
];

export default function LandingPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-5 sm:px-6">
        <Brand />
        <HeaderAction />
      </header>

      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 sm:px-6">
        <section className="grid gap-10 pt-10 pb-16 sm:pt-16 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-end">
          <div>
            <h1 className="max-w-2xl text-4xl leading-[1.05] font-bold text-foreground sm:text-6xl">
              Borrow what you need. Lend what you don&apos;t.
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted-foreground">
              LendLoop is a tool library run by your neighbors. Borrow a drill for the weekend instead of buying one
              you&apos;ll use twice, and put the ladder in your shed to work.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <HeroActions />
            </div>
          </div>
          <ol className="space-y-5 border-t border-border pt-6 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
            {STEPS.map((step, i) => (
              <li key={step.title} className="flex gap-3">
                <span
                  aria-hidden="true"
                  className="tabular flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground"
                >
                  {i + 1}
                </span>
                <div>
                  <p className="text-sm font-medium text-foreground">{step.title}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="catalog-heading" className="border-t border-border py-12">
          <div className="mb-8 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
            <h2 id="catalog-heading" className="text-2xl font-semibold">
              On the shelf right now
            </h2>
            <p className="text-sm text-muted-foreground">Sign in to see details, condition and availability.</p>
          </div>
          <PublicCatalog />
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto max-w-5xl px-4 py-6 text-sm text-muted-foreground sm:px-6">
          LendLoop · Borrow what you need. Lend what you don&apos;t.
        </div>
      </footer>
    </div>
  );
}
