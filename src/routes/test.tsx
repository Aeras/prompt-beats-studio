import { createFileRoute, redirect } from "@tanstack/react-router";

import { Pb012DefaultEntryBoundary } from "@/components/promptbeats/Pb012DefaultEntryBoundary";
import { robotsContent } from "@/lib/seo-policy";
import { HomePage } from "@/routes/index";

export const Route = createFileRoute("/test")({
  validateSearch: (search: Record<string, unknown>): { q?: string } => {
    const q = typeof search["q"] === "string" ? search["q"].trim() : "";
    return q ? { q } : {};
  },
  beforeLoad: ({ search }) => {
    if (!search.q) return;
    throw redirect({
      to: "/discover",
      search: { q: search.q },
      replace: true,
    });
  },
  head: () => ({
    meta: [
      { title: "PromptBeats — AI-Assisted Songwriting & Song Development" },
      { name: "robots", content: robotsContent("noindex") },
    ],
  }),
  component: () => (
    <Pb012DefaultEntryBoundary>
      <HomePage />
    </Pb012DefaultEntryBoundary>
  ),
});
