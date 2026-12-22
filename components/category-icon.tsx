import { Car, CookingPot, Drill, Hammer, Package, Sprout, Tent, type LucideIcon } from "lucide-react";
import type { ToolCategory } from "@/convex/domain/tools";
import { cn } from "@/lib/utils";

const ICONS: Record<ToolCategory, LucideIcon> = {
  power_tools: Drill,
  hand_tools: Hammer,
  gardening: Sprout,
  kitchen: CookingPot,
  camping: Tent,
  automotive: Car,
  other: Package,
};

/** Decorative: the category is always also written out next to it. */
export function CategoryIcon({ category, className }: { category: ToolCategory; className?: string }) {
  const Icon = ICONS[category];
  return <Icon aria-hidden="true" strokeWidth={1.75} className={cn("size-4", className)} />;
}
