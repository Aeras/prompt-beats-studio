import { describe, expect, test } from "bun:test";

async function source(path: string) {
  return Bun.file(path).text();
}

describe("AI models uninstall guard & provider discovery redesign", () => {
  test("uninstall guard migration unblocks failed/stale executions while keeping active protections", async () => {
    const sql = await source(
      "supabase/migrations/20261214013000_ai_model_uninstall_ignore_failed_and_stale_executions.sql",
    );
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.ai_model_uninstall_reasons");
    expect(sql).toContain("j.status IN ('pending','processing')");
    expect(sql).toContain("e.created_at > now() - interval '15 minutes'");
    expect(sql).toContain("j.status='processing'");
    expect(sql).not.toContain("j.status IN ('processing','failed')");
    expect(sql).toContain("default:");
    expect(sql).toContain("active_jobs");
    expect(sql).toContain("usage_pending");
    expect(sql).toContain("legacy_fallback");
    expect(sql).toContain("foreign_key");
  });

  test("all provider compatibility probes allow enough output tokens for reasoning models", async () => {
    const registry = await source("src/lib/ai-provider-registry.server.ts");
    expect(registry).toContain("max_output_tokens: 1024");
    expect(registry).toContain("max_tokens: 1024");
    expect(registry).toContain("maxOutputTokens: 1024");
    expect(registry).not.toContain("max_tokens: 120");
    expect(registry).not.toContain("maxOutputTokens: 120");
    expect(registry).toContain('key === "additionalProperties" ? undefined : value');
  });

  test("music inspiration delete guard migration unblocks stale failed/cancelled jobs", async () => {
    const sql = await source(
      "supabase/migrations/20261214040000_music_inspiration_delete_guard_ignore_stale_finished_jobs.sql",
    );
    expect(sql).toContain(
      "CREATE OR REPLACE FUNCTION public.guard_music_inspiration_model_delete()",
    );
    expect(sql).toContain(
      "CREATE OR REPLACE FUNCTION public.guard_music_inspiration_planner_delete()",
    );
    expect(sql).toContain("j.status IN ('queued','running')");
    expect(sql).toContain("j.created_at > now() - interval '15 minutes'");
  });

  test("addDiscoveredAiModel surfaces sanitized compatibility failure reasons", async () => {
    const adminFns = await source("src/lib/ai-model-admin.functions.ts");
    expect(adminFns).toContain("compatibility.generatorError");
    expect(adminFns).toContain("compatibility.qualityCheckError");
    expect(adminFns).toContain("Compatibility check failed (");
  });

  test("AiModelsPanel lets admins browse, search, select, and Check & Add only chosen models", async () => {
    const panel = await source("src/components/promptbeats/AiModelsPanel.tsx");
    expect(panel).not.toContain("runAiProviderCompatibilityTests");
    expect(panel).toContain("showDiscoveredModels");
    expect(panel).toContain("discoverySearch");
    expect(panel).toContain("hideInstalledCandidates");
    expect(panel).toContain("selectedCandidateIds");
    expect(panel).toContain("aiModels.checkAndAddSelected");
    expect(panel).toContain("aiModels.checkAndAddResults");
    expect(panel).toContain("aiModels.retry");
  });
});
