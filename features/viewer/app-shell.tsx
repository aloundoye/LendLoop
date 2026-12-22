"use client";

import type { ReactNode } from "react";
import { AppHeader } from "@/components/app-header";
import { ViewerGate } from "./viewer-gate";

/** Client shell for signed-in pages: header + viewer context. */
export function AppShell({ children }: { children: ReactNode }) {
  return <ViewerGate header={(viewer) => <AppHeader isAdmin={viewer?.role === "admin"} />}>{children}</ViewerGate>;
}
