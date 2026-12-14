import { GlobalAiUsageSwitch } from "./GlobalAiUsageSwitch";
import { InstalledAiModelsTable } from "./InstalledAiModelsTable";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AudioLines,
  Check,
  Cpu,
  DollarSign,
  HeartPulse,
  Pencil,
  PlugZap,
  RefreshCw,
  SearchCheck,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { useI18n } from "@/i18n";
import {
  addDiscoveredAiModel,
  checkAiProviderModels,
  getAdminAiModels,
  getDetectedAiProviders,
  recheckAdminAiModelHealth,
  recheckAdminAiProviderHealth,
  setAdminAiModelDefault,
  updateAdminAiModel,
  verifyInstalledAiModelCompatibility,
  type AdminAiModel,
} from "@/lib/ai-model-admin.functions";
import {
  checkAdminAiModelData,
  checkAllAdminAiModelsForUpdates,
  saveAdminAiModelVerificationSource,
} from "@/lib/ai-model-refresh.functions";
import {
  addMusicAnalyzerModel,
  checkMusicAnalyzerProviderModels,
  getMusicAnalyzerAdminModels,
  setInstalledAnalyzerV2Enabled,
  verifyInstalledAnalyzerV2,
} from "@/lib/music-analyzer-admin.functions";
import { resolveReasoningControl } from "@/lib/ai-reasoning-controller.shared";
import { cn } from "@/lib/utils";

type Reasoning = AdminAiModel["generatorReasoningEffort"];
type CheckResult = Awaited<ReturnType<typeof checkAdminAiModelData>>;
type BulkResult = Awaited<ReturnType<typeof checkAllAdminAiModelsForUpdates>>;

const toNullableNumber = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
};

function badgeClass(kind: string) {
  if (["enabled", "all_users", "verified", "healthy", "up_to_date"].includes(kind))
    return "border-emerald-400/25 bg-emerald-400/10 text-emerald-200";
  if (["testing", "selected_users", "outdated", "partial", "newer", "degraded"].includes(kind))
    return "border-amber-400/25 bg-amber-400/10 text-amber-200";
  if (["disabled", "deprecated", "archived", "failing", "unavailable"].includes(kind))
    return "border-red-400/20 bg-red-400/10 text-red-200";
  return "border-white/10 bg-white/5 text-muted-foreground";
}

function Pill({ children, kind }: { children: ReactNode; kind: string }) {
  return (
    <span className={cn("inline-flex rounded-full border px-2 py-1 text-[11px]", badgeClass(kind))}>
      {children}
    </span>
  );
}

function successorFamily(provider: string, id: string) {
  const value = id.toLowerCase().replace(/-(preview|latest)$/g, "");
  if (provider === "openai") {
    const match = value.match(/^gpt-[0-9.]+-(luna|terra|sol|astra)(?:-|$)/);
    return match ? `gpt:${match[1]}` : null;
  }
  if (provider === "anthropic") {
    const match = value.match(/^claude-(sonnet|opus|fable|haiku)-/);
    return match ? `claude:${match[1]}` : null;
  }
  if (provider === "gemini") {
    const match = value.match(/^gemini-[0-9.]+-(flash(?:-lite)?|pro|argon)(?:-|$)/);
    return match ? `gemini:${match[1]}` : null;
  }
  if (provider === "xai") return value.startsWith("grok-") ? "grok" : null;
  return null;
}

function versionVector(id: string) {
  return (id.match(/\d+(?:\.\d+)?/g) ?? []).flatMap((part) => part.split(".").map(Number));
}

function compareVersion(a: string, b: string) {
  const av = versionVector(a);
  const bv = versionVector(b);
  const n = Math.max(av.length, bv.length);
  for (let i = 0; i < n; i += 1) {
    const diff = (av[i] ?? 0) - (bv[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

function AiModelEditor({
  model,
  generatorDefault,
  qualityDefault,
  aiToolsDefault,
  onClose,
}: {
  model: AdminAiModel;
  generatorDefault: string | null;
  qualityDefault: string | null;
  aiToolsDefault: string | null;
  onClose: () => void;
}) {
  const { t, language } = useI18n();
  const qc = useQueryClient();
  const el = language === "el";
  const [displayName, setDisplayName] = useState(model.displayName);
  const [status, setStatus] = useState(model.status);
  const [accessPolicy, setAccessPolicy] = useState(model.accessPolicy);
  const [generatorEnabled, setGeneratorEnabled] = useState(model.generatorEnabled);
  const [qualityEnabled, setQualityEnabled] = useState(model.qualityCheckEnabled);
  const [generatorReasoning, setGeneratorReasoning] = useState<Reasoning>(
    model.generatorReasoningEffort,
  );
  const [qualityReasoning, setQualityReasoning] = useState<Reasoning>(
    model.qualityCheckReasoningEffort,
  );
  const [inputPrice, setInputPrice] = useState(model.inputPricePerMillion?.toString() ?? "");
  const [outputPrice, setOutputPrice] = useState(model.outputPricePerMillion?.toString() ?? "");
  const [cachedInputPrice, setCachedInputPrice] = useState(
    model.cachedInputPricePerMillion?.toString() ?? "",
  );
  const [cacheWritePrice, setCacheWritePrice] = useState(
    model.cacheWritePricePerMillion?.toString() ?? "",
  );
  const [pricingStatus, setPricingStatus] = useState(model.pricingStatus);
  const [notes, setNotes] = useState(model.notes ?? "");
  const [checkResult, setCheckResult] = useState<CheckResult | null>(null);

  const checkModel = useMutation({
    mutationFn: () => checkAdminAiModelData({ data: { id: model.id } }),
    onSuccess: (result) => {
      setCheckResult(result);
      if (result.discoveredName) setDisplayName(result.discoveredName);
      if (result.deprecated) setStatus("deprecated");
      if (result.pricing.status === "verified") {
        const p = result.pricing;
        if (p.inputPricePerMillion != null) setInputPrice(String(p.inputPricePerMillion));
        if (p.outputPricePerMillion != null) setOutputPrice(String(p.outputPricePerMillion));
        setCachedInputPrice(
          p.cachedInputPricePerMillion == null ? "" : String(p.cachedInputPricePerMillion),
        );
        setCacheWritePrice(
          p.cacheWritePricePerMillion == null ? "" : String(p.cacheWritePricePerMillion),
        );
        setPricingStatus("verified");
      }
      toast.success(
        el
          ? "Ο έλεγχος ολοκληρώθηκε. Ελέγξτε τις προτεινόμενες αλλαγές."
          : "Check complete. Review the proposed changes.",
      );
    },
    onError: (error) =>
      toast.error(
        error instanceof Error ? error.message : el ? "Ο έλεγχος απέτυχε." : "Check failed",
      ),
  });

  const verifyCompatibility = useMutation({
    mutationFn: () => verifyInstalledAiModelCompatibility({ data: { id: model.id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-ai-models"] });
      toast.success(
        el
          ? "Η επαλήθευση ολοκληρώθηκε. Ενεργοποιήστε όποια λειτουργία πέρασε τον έλεγχο."
          : "Verification finished. Enable the features that passed.",
      );
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Compatibility verification failed"),
  });

  const generatorCompatible =
    model.generatorCompatible || verifyCompatibility.data?.generatorCompatible === true;
  const qualityCompatible =
    model.qualityCheckCompatible || verifyCompatibility.data?.qualityCheckCompatible === true;

  const mutation = useMutation({
    mutationFn: async () => {
      const parsedInput = toNullableNumber(inputPrice);
      const parsedOutput = toNullableNumber(outputPrice);
      if (pricingStatus === "verified" && (parsedInput == null || parsedOutput == null))
        throw new Error(t("aiModels.verifiedPricingRequired"));

      await updateAdminAiModel({
        data: {
          id: model.id,
          expectedRevision: model.adminRevision,
          displayName,
          status,
          accessPolicy,
          generatorEnabled,
          qualityCheckEnabled: qualityEnabled,
          generatorReasoningEffort: generatorReasoning,
          qualityCheckReasoningEffort: qualityReasoning,
          inputPricePerMillion: parsedInput,
          outputPricePerMillion: parsedOutput,
          cachedInputPricePerMillion: toNullableNumber(cachedInputPrice),
          cacheWritePricePerMillion: toNullableNumber(cacheWritePrice),
          pricingStatus,
          notes: notes.trim() || null,
        },
      });

      if (checkResult) {
        await saveAdminAiModelVerificationSource({
          data: {
            id: model.id,
            pricingSource:
              checkResult.pricing.source === "unverified"
                ? "unverified"
                : checkResult.pricing.source,
            pricingSourceUrl: checkResult.pricing.sourceUrl,
            pricingCheckedAt: checkResult.pricing.checkedAt,
          },
        });
      }
    },
    onSuccess: () => {
      toast.success(t("aiModels.saved"));
      qc.invalidateQueries({ queryKey: ["admin-ai-models"] });
      onClose();
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : t("aiModels.saveError")),
  });

  const isGeneratorDefault = generatorDefault === model.providerModelId;
  const isQualityDefault = qualityDefault === model.providerModelId;
  const isAiToolsDefault = aiToolsDefault === model.providerModelId;
  const defaultRisk =
    (isGeneratorDefault && (!generatorEnabled || status !== "enabled")) ||
    (isQualityDefault && (!qualityEnabled || status !== "enabled")) ||
    (isAiToolsDefault && (!generatorEnabled || status !== "enabled"));

  const reasoningOptions: Array<[Reasoning, string]> = [
    [null, t("aiModels.providerDefault")],
    ["none", t("aiModels.none")],
    ["low", t("aiModels.low")],
    ["medium", t("aiModels.medium")],
    ["high", t("aiModels.high")],
    ["xhigh", t("aiModels.xhigh")],
    ["max", t("aiModels.max")],
  ];
  const formatReasoningOptionLabel = (value: Reasoning, baseLabel: string) => {
    if (value === null) return baseLabel;
    const res = resolveReasoningControl(model.provider, model.providerModelId, value);
    if (res.status === "unsupported") {
      return `${baseLabel} (${el ? "δεν υποστηρίζεται" : "unsupported"})`;
    }
    if (res.status === "mapped" && res.effective) {
      return `${baseLabel} (→ ${res.effective})`;
    }
    return baseLabel;
  };
  const generatorReasoningResolution = resolveReasoningControl(
    model.provider,
    model.providerModelId,
    generatorReasoning,
  );
  const qualityReasoningResolution = resolveReasoningControl(
    model.provider,
    model.providerModelId,
    qualityReasoning,
  );

  const field =
    "mt-1 w-full rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-sm text-foreground";
  const select =
    "mt-1 w-full rounded-xl border border-white/10 bg-[#17131f] px-3 py-2 text-sm text-foreground";

  const pricingStateLabel = (value: string) => {
    if (value === "verified") return t("aiModels.verified");
    if (value === "partial") return el ? "Μερικώς επιβεβαιωμένο" : "Partially verified";
    return t("aiModels.unknown");
  };

  const sourceLabel = (value: string) => {
    if (value === "official_docs") return el ? "Επίσημη τεκμηρίωση" : "Official documentation";
    if (value === "provider_metadata") return el ? "Metadata provider" : "Provider metadata";
    if (value === "verified_catalog")
      return el ? "Επαληθευμένο catalog PromptBeats" : "PromptBeats verified catalog";
    return el ? "Μη επιβεβαιωμένο" : "Unverified";
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/70 px-3 pt-3 pb-[calc(5.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm sm:items-center sm:p-4">
      <div className="glass-strong flex h-[calc(100dvh-6.5rem-env(safe-area-inset-bottom))] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-white/10 sm:h-auto sm:max-h-[92vh]">
        <div className="shrink-0 p-5 pb-3">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-bold">{t("aiModels.editTitle")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {model.provider} · {model.providerModelId}
              </p>
            </div>
            <button
              onClick={onClose}
              aria-label={t("aiModels.close")}
              className="rounded-xl border border-white/10 p-2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">
          {defaultRisk && (
            <div className="mb-4 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-3 text-sm text-amber-100">
              {t("aiModels.defaultProtection")}
            </div>
          )}

          <div className="mb-5 rounded-2xl border border-white/10 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold">
                  {el ? "Επαλήθευση συμβατότητας" : "Compatibility verification"}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {el
                    ? "Δοκιμάζει ξεχωριστά Generator και Quality Check με μικρές κλήσεις στον πραγματικό πάροχο. Μπορεί να υπάρξει μικρή χρέωση. Δεν ενεργοποιεί αυτόματα το μοντέλο."
                    : "Tests Generator and Quality Check separately with small real-provider calls. Small charges may apply. Does not enable the model automatically."}
                </p>
              </div>
              <button
                type="button"
                disabled={verifyCompatibility.isPending || mutation.isPending}
                onClick={() => verifyCompatibility.mutate()}
                className="inline-flex items-center gap-2 rounded-xl border border-primary/30 px-3 py-2 text-sm font-semibold text-primary disabled:opacity-50"
              >
                <SearchCheck
                  className={cn("h-4 w-4", verifyCompatibility.isPending && "animate-pulse")}
                />
                {verifyCompatibility.isPending
                  ? el
                    ? "Επαλήθευση…"
                    : "Verifying…"
                  : el
                    ? "Επαλήθευση"
                    : "Verify"}
              </button>
            </div>
            {verifyCompatibility.data && (
              <div className="mt-3 space-y-1 text-xs">
                <p>
                  {el ? "Generator:" : "Generator:"}{" "}
                  {verifyCompatibility.data.generatorCompatible
                    ? el
                      ? "Επαληθεύτηκε"
                      : "Verified"
                    : el
                      ? "Δεν επαληθεύτηκε"
                      : "Not verified"}
                </p>
                <p>
                  Quality Check:{" "}
                  {verifyCompatibility.data.qualityCheckCompatible
                    ? el
                      ? "Επαληθεύτηκε"
                      : "Verified"
                    : el
                      ? "Δεν επαληθεύτηκε"
                      : "Not verified"}
                </p>
                {verifyCompatibility.data.generatorError && (
                  <p className="text-amber-200">
                    Generator: {verifyCompatibility.data.generatorError}
                  </p>
                )}
                {verifyCompatibility.data.qualityCheckError && (
                  <p className="text-amber-200">
                    Quality Check: {verifyCompatibility.data.qualityCheckError}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="mb-5 rounded-2xl border border-primary/25 bg-primary/5 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-display text-sm font-semibold">
                  {el ? "Έλεγχος & αυτόματη συμπλήρωση" : "Check & Fill"}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {el
                    ? "Ελέγχει availability, metadata και pricing από επίσημες πηγές. Δεν αποθηκεύει τίποτα μέχρι να πατήσετε Αποθήκευση."
                    : "Checks availability, metadata and pricing from official sources. Nothing is saved until you press Save."}
                </p>
              </div>
              <button
                disabled={checkModel.isPending}
                onClick={() => checkModel.mutate()}
                className="inline-flex items-center gap-2 rounded-xl border border-primary/30 px-3 py-2 text-sm font-semibold text-primary disabled:opacity-50"
              >
                <SearchCheck className={cn("h-4 w-4", checkModel.isPending && "animate-pulse")} />
                {checkModel.isPending
                  ? el
                    ? "Έλεγχος…"
                    : "Checking…"
                  : el
                    ? "Έλεγχος & συμπλήρωση"
                    : "Check & Fill"}
              </button>
            </div>

            {checkResult && (
              <div className="mt-4 space-y-2 text-xs">
                <div className="flex flex-wrap gap-2">
                  <Pill kind={checkResult.available ? "enabled" : "unavailable"}>
                    {checkResult.available
                      ? el
                        ? "Διαθέσιμο"
                        : "Available"
                      : el
                        ? "Δεν βρέθηκε"
                        : "Unavailable"}
                  </Pill>
                  <Pill kind={checkResult.pricing.status === "verified" ? "verified" : "unknown"}>
                    {el ? "Τιμολόγηση" : "Pricing"}: {pricingStateLabel(checkResult.pricing.status)}
                  </Pill>
                  {checkResult.contextWindow != null && (
                    <Pill kind="unknown">
                      Context: {checkResult.contextWindow.toLocaleString()}
                    </Pill>
                  )}
                </div>
                <p className="text-muted-foreground break-words">
                  {el ? "Πηγή" : "Source"}: {sourceLabel(checkResult.pricing.source)}
                  {checkResult.pricing.sourceUrl ? ` · ${checkResult.pricing.sourceUrl}` : ""}
                </p>
                {checkResult.changes.length > 0 ? (
                  <div className="rounded-xl border border-white/10 bg-black/15 p-3">
                    <div className="font-semibold">
                      {el ? "Προτεινόμενες αλλαγές" : "Proposed changes"}
                    </div>
                    {checkResult.changes.map((change) => (
                      <div key={change.field} className="mt-1 text-muted-foreground">
                        {change.field}: {String(change.current ?? "—")} →{" "}
                        <span className="text-foreground">{String(change.suggested ?? "—")}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-muted-foreground">
                    {el
                      ? "Δεν βρέθηκαν αλλαγές στα επαληθεύσιμα πεδία."
                      : "No changes found in verifiable fields."}
                  </p>
                )}
                {checkResult.likelySuccessors.length > 0 && (
                  <p className="text-amber-200">
                    {el ? "Πιθανή νεότερη έκδοση:" : "Likely newer version:"}{" "}
                    {checkResult.likelySuccessors.map((x) => x.id).join(", ")}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <label className="text-xs text-muted-foreground">
              {t("aiModels.displayName")}
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className={field}
              />
            </label>
            <label className="text-xs text-muted-foreground">
              {t("aiModels.modelId")}
              <input value={model.providerModelId} disabled className={field} />
            </label>
            <label className="text-xs text-muted-foreground">
              {t("aiModels.lifecycleStatus")}
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as AdminAiModel["status"])}
                className={select}
              >
                <option value="testing">{t("aiModels.testing")}</option>
                <option value="enabled">{t("aiModels.enabled")}</option>
                <option value="disabled">{t("aiModels.disabled")}</option>
                <option value="deprecated">{t("aiModels.deprecated")}</option>
                <option value="archived">{t("aiModels.archived")}</option>
              </select>
            </label>
            <label className="text-xs text-muted-foreground">
              {t("aiModels.accessPolicy")}
              <select
                value={accessPolicy}
                onChange={(e) => setAccessPolicy(e.target.value as AdminAiModel["accessPolicy"])}
                className={select}
              >
                <option value="admin_only">{t("aiModels.adminOnly")}</option>
                <option value="selected_users">{t("aiModels.selectedUsers")}</option>
                <option value="all_users">{t("aiModels.allUsers")}</option>
              </select>
            </label>
            <label className="flex items-center gap-3 rounded-2xl border border-white/10 p-3 text-sm">
              <input
                type="checkbox"
                checked={generatorEnabled}
                disabled={!generatorCompatible}
                onChange={(e) => setGeneratorEnabled(e.target.checked)}
              />
              {t("aiModels.useGenerator")}
            </label>
            <label className="flex items-center gap-3 rounded-2xl border border-white/10 p-3 text-sm">
              <input
                type="checkbox"
                checked={qualityEnabled}
                disabled={!qualityCompatible}
                onChange={(e) => setQualityEnabled(e.target.checked)}
              />
              {t("aiModels.useQualityCheck")}
            </label>
            <label className="text-xs text-muted-foreground">
              {t("aiModels.generatorReasoning")}
              <select
                value={generatorReasoning ?? ""}
                onChange={(e) => setGeneratorReasoning((e.target.value || null) as Reasoning)}
                className={select}
              >
                {reasoningOptions.map(([value, label]) => (
                  <option key={value ?? "default"} value={value ?? ""}>
                    {formatReasoningOptionLabel(value, label)}
                  </option>
                ))}
              </select>
              {generatorReasoningResolution.status === "unsupported" ? (
                <span className="mt-1 block text-[11px] text-amber-300">
                  {el
                    ? "Δεν υποστηρίζεται από αυτό το μοντέλο — δεν θα εφαρμοστεί (θα χρησιμοποιηθεί η προεπιλογή του provider)."
                    : "Not supported by this model — will not be applied (provider default will be used)."}
                </span>
              ) : generatorReasoningResolution.status === "mapped" &&
                generatorReasoningResolution.effective ? (
                <span className="mt-1 block text-[11px] text-sky-300">
                  {el
                    ? `Θα εφαρμοστεί ως ${generatorReasoningResolution.effective}.`
                    : `Will apply as ${generatorReasoningResolution.effective}.`}
                </span>
              ) : null}
            </label>
            <label className="text-xs text-muted-foreground">
              {t("aiModels.qualityReasoning")}
              <select
                value={qualityReasoning ?? ""}
                onChange={(e) => setQualityReasoning((e.target.value || null) as Reasoning)}
                className={select}
              >
                {reasoningOptions.map(([value, label]) => (
                  <option key={value ?? "default"} value={value ?? ""}>
                    {formatReasoningOptionLabel(value, label)}
                  </option>
                ))}
              </select>
              {qualityReasoningResolution.status === "unsupported" ? (
                <span className="mt-1 block text-[11px] text-amber-300">
                  {el
                    ? "Δεν υποστηρίζεται από αυτό το μοντέλο — δεν θα εφαρμοστεί (θα χρησιμοποιηθεί η προεπιλογή του provider)."
                    : "Not supported by this model — will not be applied (provider default will be used)."}
                </span>
              ) : qualityReasoningResolution.status === "mapped" &&
                qualityReasoningResolution.effective ? (
                <span className="mt-1 block text-[11px] text-sky-300">
                  {el
                    ? `Θα εφαρμοστεί ως ${qualityReasoningResolution.effective}.`
                    : `Will apply as ${qualityReasoningResolution.effective}.`}
                </span>
              ) : null}
            </label>
          </div>

          <div className="mt-6 rounded-2xl border border-white/10 bg-black/15 p-4">
            <div className="flex items-center gap-2">
              <DollarSign className="h-4 w-4 text-primary" />
              <h3 className="font-display text-sm font-semibold">{t("aiModels.pricing")}</h3>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {el
                ? "Οι τιμές μπορούν να συμπληρωθούν από API metadata, επίσημη τεκμηρίωση ή το επαληθευμένο catalog του PromptBeats."
                : "Prices can be filled from API metadata, official documentation, or the PromptBeats verified catalog."}
            </p>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              <label className="text-xs text-muted-foreground">
                {t("aiModels.inputPrice")}
                <input
                  inputMode="decimal"
                  value={inputPrice}
                  onChange={(e) => setInputPrice(e.target.value)}
                  className={field}
                />
              </label>
              <label className="text-xs text-muted-foreground">
                {t("aiModels.outputPrice")}
                <input
                  inputMode="decimal"
                  value={outputPrice}
                  onChange={(e) => setOutputPrice(e.target.value)}
                  className={field}
                />
              </label>
              <label className="text-xs text-muted-foreground">
                {t("aiModels.cachedInputPrice")}
                <input
                  inputMode="decimal"
                  value={cachedInputPrice}
                  onChange={(e) => setCachedInputPrice(e.target.value)}
                  className={field}
                />
              </label>
              <label className="text-xs text-muted-foreground">
                {t("aiModels.cacheWritePrice")}
                <input
                  inputMode="decimal"
                  value={cacheWritePrice}
                  onChange={(e) => setCacheWritePrice(e.target.value)}
                  className={field}
                />
              </label>
              <label className="text-xs text-muted-foreground">
                {t("aiModels.pricingStatus")}
                <select
                  value={pricingStatus}
                  onChange={(e) =>
                    setPricingStatus(e.target.value as AdminAiModel["pricingStatus"])
                  }
                  className={select}
                >
                  <option value="verified">{t("aiModels.verified")}</option>
                  <option value="unknown">{t("aiModels.unknown")}</option>
                  <option value="outdated">{t("aiModels.outdated")}</option>
                </select>
              </label>
              <div className="rounded-xl border border-white/10 p-3">
                <p className="text-xs text-muted-foreground">{t("aiModels.pricingUpdated")}</p>
                <p className="mt-1 text-sm">
                  {model.pricingUpdatedAt
                    ? new Date(model.pricingUpdatedAt).toLocaleString(
                        language === "el" ? "el-GR" : "en-US",
                      )
                    : "—"}
                </p>
              </div>
            </div>
          </div>

          <label className="mt-4 block text-xs text-muted-foreground">
            {t("aiModels.notes")}
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={2000}
              className="mt-1 min-h-24 w-full rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-sm text-foreground"
            />
          </label>
        </div>

        <div className="shrink-0 border-t border-white/10 bg-background/95 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] backdrop-blur-md sm:bg-transparent sm:p-5 sm:backdrop-blur-none">
          <div className="flex flex-wrap gap-3">
            <button
              disabled={mutation.isPending || defaultRisk}
              onClick={() => mutation.mutate()}
              className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              {mutation.isPending ? t("aiModels.saving") : t("aiModels.save")}
            </button>
            <button
              onClick={onClose}
              className="rounded-xl border border-white/10 px-4 py-2 text-sm text-muted-foreground hover:text-foreground"
            >
              {t("aiModels.close")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AiModelsPanel({ onManageUserAccess }: { onManageUserAccess?: () => void }) {
  const { t, language } = useI18n();
  const el = language === "el";
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-ai-models"],
    queryFn: () => getAdminAiModels(),
    staleTime: 15_000,
  });
  const providersQuery = useQuery({
    queryKey: ["admin-ai-providers"],
    queryFn: () => getDetectedAiProviders(),
    staleTime: 30_000,
  });
  const musicAnalyzerModelsQuery = useQuery({
    queryKey: ["admin-music-analyzer-models"],
    queryFn: () => getMusicAnalyzerAdminModels(),
    staleTime: 15_000,
  });
  const [generatorDefault, setGeneratorDefault] = useState("");
  const [qualityDefault, setQualityDefault] = useState("");
  const [aiToolsDefault, setAiToolsDefault] = useState("");
  const [editing, setEditing] = useState<AdminAiModel | null>(null);
  const [selectedProvider, setSelectedProvider] = useState("");
  const [musicAnalyzerProvider, setMusicAnalyzerProvider] = useState("");
  const [addedModelIds, setAddedModelIds] = useState<Set<string>>(() => new Set());
  const [showDiscoveredModels, setShowDiscoveredModels] = useState(false);
  const [discoverySearch, setDiscoverySearch] = useState("");
  const [hideInstalledCandidates, setHideInstalledCandidates] = useState(true);
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<Set<string>>(() => new Set());
  const [batchProgress, setBatchProgress] = useState({ completed: 0, total: 0 });
  const batchCancelRef = useRef(false);
  const [batchResults, setBatchResults] = useState<
    Array<{
      id: string;
      name: string;
      ok: boolean;
      compatibilityStatus?: string;
      error?: string;
    }>
  >([]);
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);

  useEffect(() => {
    const providers = providersQuery.data?.providers ?? [];
    if (!providers.length) setSelectedProvider("");
    else if (!providers.some((provider) => provider.id === selectedProvider))
      setSelectedProvider(providers[0]!.id);
  }, [providersQuery.data, selectedProvider]);

  useEffect(() => {
    const providers = providersQuery.data?.providers ?? [];
    if (!providers.length) setMusicAnalyzerProvider("");
    else if (!providers.some((provider) => provider.id === musicAnalyzerProvider))
      setMusicAnalyzerProvider(providers[0]!.id);
  }, [providersQuery.data, musicAnalyzerProvider]);

  useEffect(() => {
    if (!data) return;
    setGeneratorDefault(data.generatorDefault ?? "");
    setQualityDefault(data.qualityDefault ?? "");
    setAiToolsDefault(data.aiToolsDefault ?? "");
  }, [data]);

  const providerCheck = useMutation({
    mutationFn: (providerId: string) =>
      checkAiProviderModels({ data: { providerId: providerId as any } }),
    onSuccess: () => {
      batchCancelRef.current = true;
      setBatchProgress({ completed: 0, total: 0 });
      setAddedModelIds(new Set());
      setSelectedCandidateIds(new Set());
      setBatchResults([]);
      setDiscoverySearch("");
      setShowDiscoveredModels(true);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("aiModels.providerCheckError")),
  });

  const batchAddModels = useMutation({
    mutationFn: async (input: {
      providerId: string;
      models: Array<{ id: string; name: string }>;
    }) => {
      batchCancelRef.current = false;
      setBatchProgress({ completed: 0, total: input.models.length });
      let addedCount = 0;
      let failedCount = 0;
      for (let index = 0; index < input.models.length; index += 1) {
        if (batchCancelRef.current) break;
        const target = input.models[index]!;
        try {
          const result = await addDiscoveredAiModel({
            data: { providerId: input.providerId as any, modelId: target.id },
          });
          addedCount += 1;
          setAddedModelIds((current) => new Set(current).add(result.model));
          setSelectedCandidateIds((current) => {
            const next = new Set(current);
            next.delete(target.id);
            return next;
          });
          setBatchResults((current) => [
            ...current.filter((item) => item.id !== target.id),
            {
              id: target.id,
              name: target.name,
              ok: true,
              compatibilityStatus: result.compatibility.status,
            },
          ]);
        } catch (error) {
          failedCount += 1;
          setBatchResults((current) => [
            ...current.filter((item) => item.id !== target.id),
            {
              id: target.id,
              name: target.name,
              ok: false,
              error: error instanceof Error ? error.message : t("aiModels.addModelError"),
            },
          ]);
        }
        setBatchProgress({ completed: index + 1, total: input.models.length });
      }
      if (addedCount > 0) {
        await qc.invalidateQueries({ queryKey: ["admin-ai-models"] });
      }
      return { addedCount, failedCount, cancelled: batchCancelRef.current };
    },
    onSuccess: (summary) => {
      if (summary.addedCount > 0 && summary.failedCount === 0) {
        toast.success(
          summary.addedCount === 1
            ? t("aiModels.modelAdded")
            : el
              ? `Προστέθηκαν ${summary.addedCount} μοντέλα ως Testing / Μόνο Admin.`
              : `Added ${summary.addedCount} models as Testing / Admin only.`,
        );
      } else if (summary.addedCount > 0 && summary.failedCount > 0) {
        toast.warning(
          el
            ? `Προστέθηκαν ${summary.addedCount} μοντέλα · ${summary.failedCount} απέτυχαν στον έλεγχο.`
            : `Added ${summary.addedCount} models · ${summary.failedCount} failed verification.`,
        );
      } else if (summary.failedCount > 0) {
        toast.error(
          el
            ? "Κανένα επιλεγμένο μοντέλο δεν πέρασε τον έλεγχο συμβατότητας. Δες τις λεπτομέρειες παρακάτω."
            : "None of the selected models passed compatibility verification. See details below.",
        );
      }
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("aiModels.addModelError")),
  });

  const musicAnalyzerProviderCheck = useMutation({
    mutationFn: (providerId: string) =>
      checkMusicAnalyzerProviderModels({ data: { providerId: providerId as any } }),
    onError: (e) =>
      toast.error(
        e instanceof Error
          ? e.message
          : el
            ? "Ο έλεγχος Music Analyzer απέτυχε."
            : "Music Analyzer discovery failed.",
      ),
  });

  const addMusicAnalyzer = useMutation({
    mutationFn: (modelId: string) =>
      addMusicAnalyzerModel({
        data: { providerId: musicAnalyzerProvider as any, modelId },
      }),
    onSuccess: () => {
      toast.success(
        el ? "Το μοντέλο προστέθηκε στο Music Analyzer." : "Model added to Music Analyzer.",
      );
      qc.invalidateQueries({ queryKey: ["admin-music-analyzer-models"] });
      qc.invalidateQueries({ queryKey: ["song-analyzer-access"], exact: false });
      musicAnalyzerProviderCheck.reset();
    },
    onError: (e) =>
      toast.error(
        e instanceof Error
          ? e.message
          : el
            ? "Δεν ήταν δυνατή η προσθήκη."
            : "Could not add Music Analyzer model.",
      ),
  });

  const setAnalyzerV2Enabled = useMutation({
    mutationFn: (args: {
      providerId: "gemini" | "openai" | "openrouter";
      modelId: string;
      enabled: boolean;
    }) => setInstalledAnalyzerV2Enabled({ data: args }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-music-analyzer-models"] });
      qc.invalidateQueries({ queryKey: ["song-analyzer-access"], exact: false });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "V2 opt-in failed."),
  });

  const verifyAnalyzerV2 = useMutation({
    mutationFn: (args: { providerId: "gemini" | "openai" | "openrouter"; modelId: string }) =>
      verifyInstalledAnalyzerV2({ data: args }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["admin-music-analyzer-models"] });
      qc.invalidateQueries({ queryKey: ["song-analyzer-access"], exact: false });
      toast[result.outcome === "passed" ? "success" : "error"](
        result.outcome === "passed"
          ? el
            ? "Ο έλεγχος audio API πέρασε. Ενεργοποιήθηκε η V2."
            : "Audio API probe passed. V2 was enabled."
          : result.outcome === "inconclusive"
            ? el
              ? "Ο έλεγχος ήταν ασαφής. Μπορείς να ενεργοποιήσεις χειροκίνητα τη V2."
              : "Probe inconclusive; you may manually opt in."
            : el
              ? "Ο έλεγχος audio API απέτυχε. Μπορείς να δοκιμάσεις χειροκίνητα."
              : "Audio API probe failed; manual opt-in remains available.",
      );
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Audio probe failed."),
  });

  const modelHealth = useMutation({
    mutationFn: (id: string) => recheckAdminAiModelHealth({ data: { id } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-ai-models"] }),
    onError: (e) => toast.error(e instanceof Error ? e.message : t("aiModels.healthCheckError")),
  });
  const providerHealth = useMutation({
    mutationFn: (providerId: string) =>
      recheckAdminAiProviderHealth({ data: { providerId: providerId as any } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-ai-models"] }),
    onError: (e) => toast.error(e instanceof Error ? e.message : t("aiModels.healthCheckError")),
  });
  const setDefault = useMutation({
    mutationFn: (input: { operation: "generator" | "quality_check" | "ai_tools"; model: string }) =>
      setAdminAiModelDefault({ data: input as any }),
    onSuccess: () => {
      toast.success(t("aiModels.defaultSaved"));
      qc.invalidateQueries({ queryKey: ["admin-ai-models"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("aiModels.defaultSaveError")),
  });
  const bulkCheck = useMutation({
    mutationFn: () => checkAllAdminAiModelsForUpdates(),
    onSuccess: (result) => {
      setBulkResult(result);
      toast.success(el ? "Ο μαζικός έλεγχος ολοκληρώθηκε." : "Model update scan complete.");
    },
    onError: (e) =>
      toast.error(
        e instanceof Error
          ? e.message
          : el
            ? "Ο έλεγχος ενημερώσεων απέτυχε."
            : "Update scan failed",
      ),
  });

  // Default selectors reflect the active installed registry automatically.
  // Keep operation-specific eligibility checks when saving a default.
  const generatorOptions = data?.models.filter((model) => model.status === "enabled") ?? [];
  const qualityOptions = generatorOptions;
  const aiToolsOptions = generatorOptions;

  const canSetOperationDefault = (
    model: (typeof generatorOptions)[number],
    operation: "generator" | "quality_check" | "ai_tools",
  ) =>
    model.status === "enabled" &&
    (operation === "quality_check"
      ? model.qualityCheckCompatible && model.qualityCheckEnabled
      : model.generatorCompatible && model.generatorEnabled);

  if (isLoading) return <p className="text-sm text-muted-foreground">{t("aiModels.loading")}</p>;
  if (error || !data)
    return (
      <div className="glass rounded-2xl p-4 text-sm text-red-300">{t("aiModels.loadError")}</div>
    );

  const compatibilityLabel = (value: string) => {
    if (value === "compatible") return el ? "Συμβατό" : "Compatible";
    if (value === "generator_only") return el ? "Μόνο Generator" : "Generator only";
    if (value === "quality_check_only") return el ? "Μόνο Quality Check" : "Quality Check only";
    if (value === "inconclusive") return el ? "Ασαφές" : "Inconclusive";
    return el ? "Μη συμβατό" : "Unsupported";
  };

  const selectedDiscovery =
    providerCheck.data?.provider.id === selectedProvider ? providerCheck.data : null;
  const installedForProvider = data.models.filter((m) => m.provider === selectedProvider);
  const fastSuccessorIds = new Set(
    selectedDiscovery
      ? selectedDiscovery.models
          .filter((candidate) => {
            if (candidate.installed || candidate.deprecated) return false;
            return installedForProvider.some((installed) => {
              const a = successorFamily(selectedProvider, installed.providerModelId);
              const b = successorFamily(selectedProvider, candidate.id);
              return (
                a && b && a === b && compareVersion(candidate.id, installed.providerModelId) > 0
              );
            });
          })
          .map((candidate) => candidate.id)
      : [],
  );

  const discoveryQuery = discoverySearch.trim().toLowerCase();
  const filteredDiscoveredModels = selectedDiscovery
    ? selectedDiscovery.models
        .filter((model) => {
          const isInstalled = model.installed || addedModelIds.has(model.id);
          if (hideInstalledCandidates && isInstalled) return false;
          if (!discoveryQuery) return true;
          return (
            model.name.toLowerCase().includes(discoveryQuery) ||
            model.id.toLowerCase().includes(discoveryQuery)
          );
        })
        .sort((a, b) => {
          const aNewer = fastSuccessorIds.has(a.id) ? 0 : 1;
          const bNewer = fastSuccessorIds.has(b.id) ? 0 : 1;
          if (aNewer !== bNewer) return aNewer - bNewer;
          return a.name.localeCompare(b.name);
        })
    : [];

  const selectedCandidatesToAdd = selectedDiscovery
    ? selectedDiscovery.models
        .filter(
          (model) =>
            selectedCandidateIds.has(model.id) &&
            !model.installed &&
            !model.deprecated &&
            !addedModelIds.has(model.id),
        )
        .map((model) => ({ id: model.id, name: model.name }))
    : [];

  const musicDiscovery =
    musicAnalyzerProviderCheck.data?.provider.id === musicAnalyzerProvider
      ? musicAnalyzerProviderCheck.data
      : null;

  return (
    <div className="space-y-5">
      <GlobalAiUsageSwitch />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold">{t("aiModels.title")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("aiModels.subtitle")}</p>
        </div>
        <button
          disabled={bulkCheck.isPending}
          onClick={() => bulkCheck.mutate()}
          className="inline-flex items-center gap-2 rounded-xl border border-primary/30 px-4 py-2 text-sm font-semibold text-primary disabled:opacity-50"
        >
          <Sparkles className={cn("h-4 w-4", bulkCheck.isPending && "animate-pulse")} />
          {bulkCheck.isPending
            ? el
              ? "Έλεγχος όλων…"
              : "Checking all…"
            : el
              ? "Έλεγχος όλων για ενημερώσεις"
              : "Check all models for updates"}
        </button>
      </div>

      {bulkResult && (
        <div className="glass rounded-2xl p-4">
          <div className="flex flex-wrap gap-2">
            <Pill kind="up_to_date">
              {el ? "Ενημερωμένα" : "Up to date"}: {bulkResult.summary.upToDate}
            </Pill>
            <Pill kind="outdated">
              {el ? "Αλλαγές" : "Changed"}: {bulkResult.summary.changed}
            </Pill>
            <Pill kind="newer">
              {el ? "Νεότερη έκδοση" : "Newer version"}: {bulkResult.summary.newerVersion}
            </Pill>
            <Pill kind="unavailable">
              {el ? "Μη διαθέσιμα" : "Unavailable"}: {bulkResult.summary.unavailable}
            </Pill>
          </div>
          <div className="mt-3 max-h-72 space-y-2 overflow-auto">
            {bulkResult.reports
              .filter(
                (r) =>
                  r.changes.length || r.likelySuccessors.length || r.error || r.available === false,
              )
              .map((report) => (
                <div key={report.id} className="rounded-xl border border-white/10 p-3 text-xs">
                  <div className="font-semibold">
                    {report.displayName}{" "}
                    <span className="text-muted-foreground">({report.providerModelId})</span>
                  </div>
                  {report.changes.map((change: any) => (
                    <div key={change.field} className="mt-1 text-muted-foreground">
                      {change.field}: {String(change.current ?? "—")} →{" "}
                      <span className="text-foreground">{String(change.suggested ?? "—")}</span>
                    </div>
                  ))}
                  {report.likelySuccessors.length > 0 && (
                    <div className="mt-1 text-amber-200">
                      {el ? "Πιθανή νεότερη έκδοση:" : "Likely newer version:"}{" "}
                      {report.likelySuccessors.map((x: any) => x.id).join(", ")}
                    </div>
                  )}
                  {report.error && <div className="mt-1 text-red-200">{report.error}</div>}
                </div>
              ))}
          </div>
        </div>
      )}

      <div
        data-testid="ai-model-defaults"
        className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-3"
      >
        {(
          [
            [
              "generator",
              t("aiModels.generatorDefault"),
              generatorDefault,
              setGeneratorDefault,
              generatorOptions,
            ],
            [
              "ai_tools",
              t("aiModels.aiToolsDefault"),
              aiToolsDefault,
              setAiToolsDefault,
              aiToolsOptions,
            ],
            [
              "quality_check",
              t("aiModels.qualityDefault"),
              qualityDefault,
              setQualityDefault,
              qualityOptions,
            ],
          ] as const
        ).map(([operation, label, value, setter, options]) => (
          <div key={operation} className="glass min-w-0 max-w-full rounded-2xl p-4">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Cpu className="h-4 w-4 text-primary" />
              {label}
            </div>
            <div className="mt-3 flex min-w-0 flex-col gap-2 sm:flex-row">
              <select
                value={value}
                onChange={(e) => setter(e.target.value)}
                className="block w-full min-w-0 max-w-full flex-1 rounded-xl border border-white/10 bg-[#17131f] px-3 py-2 text-sm"
              >
                {options
                  .slice()
                  .sort((a, b) => {
                    const usableA = canSetOperationDefault(a, operation) ? 0 : 1;
                    const usableB = canSetOperationDefault(b, operation) ? 0 : 1;
                    return usableA - usableB || a.displayName.localeCompare(b.displayName);
                  })
                  .map((m) => (
                    <option
                      key={m.id}
                      value={m.providerModelId}
                      disabled={!canSetOperationDefault(m, operation)}
                    >
                      {m.displayName}
                      {canSetOperationDefault(m, operation)
                        ? ""
                        : m.status === "testing"
                          ? el
                            ? " — Δοκιμαστικό (όχι προεπιλογή)"
                            : " — Testing (not a default)"
                          : m.status !== "enabled"
                            ? el
                              ? " — Ανενεργό"
                              : " — Inactive"
                            : el
                              ? " — Μη διαθέσιμο για αυτή τη λειτουργία"
                              : " — Unavailable for this operation"}
                    </option>
                  ))}
              </select>
              <button
                disabled={
                  !value ||
                  setDefault.isPending ||
                  !options.some(
                    (m) => m.providerModelId === value && canSetOperationDefault(m, operation),
                  )
                }
                onClick={() => setDefault.mutate({ operation, model: value })}
                className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
              >
                {t("aiModels.saveDefault")}
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="glass overflow-hidden rounded-2xl">
        <div className="border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <PlugZap className="h-4 w-4 text-primary" />
            <h3 className="font-display text-sm font-semibold">{t("aiModels.providers")}</h3>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{t("aiModels.providersHint")}</p>
        </div>
        <div className="p-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <select
              value={selectedProvider}
              onChange={(e) => {
                setSelectedProvider(e.target.value);
                providerCheck.reset();
                batchCancelRef.current = true;
                batchAddModels.reset();
                setAddedModelIds(new Set());
                setSelectedCandidateIds(new Set());
                setBatchResults([]);
                setShowDiscoveredModels(false);
                setDiscoverySearch("");
              }}
              className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#17131f] px-3 py-2 text-sm"
            >
              {providersQuery.data?.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <button
              disabled={!selectedProvider || providerCheck.isPending}
              onClick={() => providerCheck.mutate(selectedProvider)}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              <RefreshCw className={cn("h-4 w-4", providerCheck.isPending && "animate-spin")} />
              {providerCheck.isPending ? t("aiModels.checkingApi") : t("aiModels.checkApi")}
            </button>
            <button
              disabled={!selectedProvider || providerHealth.isPending}
              onClick={() => providerHealth.mutate(selectedProvider)}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-2 text-sm"
            >
              <HeartPulse className="h-4 w-4" />
              {providerHealth.isPending
                ? t("aiModels.recheckingProvider")
                : t("aiModels.recheckProvider")}
            </button>
          </div>

          {selectedDiscovery && (
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                {[
                  [t("aiModels.returnedCount"), selectedDiscovery.summary.returned],
                  [t("aiModels.candidateCount"), selectedDiscovery.summary.candidates],
                  [t("aiModels.installedCount"), selectedDiscovery.summary.installed],
                  [t("aiModels.excludedCount"), selectedDiscovery.summary.excluded],
                ].map(([label, value]) => (
                  <div
                    key={String(label)}
                    className="rounded-xl border border-white/10 bg-black/15 p-3"
                  >
                    <div className="text-xs text-muted-foreground">{label}</div>
                    <div className="mt-1 text-lg font-semibold">{value}</div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-black/15 p-3">
                <div className="text-xs text-muted-foreground">
                  {el
                    ? `Η σύνδεση με ${selectedDiscovery.provider.label} είναι ενεργή. Επίλεξε μόνο τα μοντέλα που θέλεις για έλεγχο συμβατότητας & προσθήκη.`
                    : `Connected to ${selectedDiscovery.provider.label}. Select only the models you want to verify and add.`}
                </div>
                <button
                  type="button"
                  onClick={() => setShowDiscoveredModels((open) => !open)}
                  className="shrink-0 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary"
                >
                  {showDiscoveredModels
                    ? t("aiModels.hideAvailableModels")
                    : `${t("aiModels.showAvailableModels")} (${selectedDiscovery.models.length})`}
                </button>
              </div>

              {showDiscoveredModels && (
                <div className="rounded-2xl border border-white/10 bg-black/15 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <input
                      type="search"
                      value={discoverySearch}
                      onChange={(e) => setDiscoverySearch(e.target.value)}
                      placeholder={t("aiModels.searchAvailableModels")}
                      aria-label={t("aiModels.searchAvailableModels")}
                      className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#17131f] px-3 py-2 text-sm text-foreground"
                    />
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-purple-500"
                        checked={hideInstalledCandidates}
                        onChange={(e) => setHideInstalledCandidates(e.target.checked)}
                      />
                      {t("aiModels.hideInstalled")}
                    </label>
                  </div>

                  {filteredDiscoveredModels.length === 0 ? (
                    <div className="mt-3 rounded-xl border border-white/10 p-4 text-xs text-muted-foreground">
                      {t("aiModels.noMatchingModels")}
                    </div>
                  ) : (
                    <div className="mt-3 max-h-96 divide-y divide-white/5 overflow-auto rounded-xl border border-white/10">
                      {filteredDiscoveredModels.map((candidate) => {
                        const isInstalled = candidate.installed || addedModelIds.has(candidate.id);
                        const disabled =
                          isInstalled || candidate.deprecated || batchAddModels.isPending;
                        const checked = selectedCandidateIds.has(candidate.id);
                        const result = batchResults.find((item) => item.id === candidate.id);
                        return (
                          <label
                            key={candidate.id}
                            className={cn(
                              "flex cursor-pointer items-start gap-3 p-3 transition-colors hover:bg-white/[0.03]",
                              disabled && "cursor-default opacity-75",
                            )}
                          >
                            <input
                              type="checkbox"
                              className="mt-0.5 h-4 w-4 shrink-0 accent-purple-500"
                              checked={checked}
                              disabled={disabled}
                              onChange={() =>
                                setSelectedCandidateIds((current) => {
                                  const next = new Set(current);
                                  if (next.has(candidate.id)) next.delete(candidate.id);
                                  else next.add(candidate.id);
                                  return next;
                                })
                              }
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium break-words">{candidate.name}</span>
                                {fastSuccessorIds.has(candidate.id) && !isInstalled && (
                                  <Pill kind="newer">{t("aiModels.newerVersion")}</Pill>
                                )}
                                {isInstalled && (
                                  <Pill kind="enabled">
                                    {addedModelIds.has(candidate.id)
                                      ? t("aiModels.added")
                                      : t("aiModels.alreadyInstalled")}
                                  </Pill>
                                )}
                                {candidate.deprecated && (
                                  <Pill kind="deprecated">{t("aiModels.providerDeprecated")}</Pill>
                                )}
                                {result && !result.ok && (
                                  <Pill kind="failing">{el ? "Απέτυχε" : "Failed"}</Pill>
                                )}
                              </div>
                              <div className="mt-0.5 break-all text-xs text-muted-foreground">
                                {candidate.id}
                                {candidate.contextWindow
                                  ? ` · ${candidate.contextWindow.toLocaleString()} context`
                                  : ""}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>
                        {selectedCandidatesToAdd.length} {el ? "επιλεγμένα" : "selected"}
                      </span>
                      {selectedCandidatesToAdd.length > 0 && !batchAddModels.isPending && (
                        <button
                          type="button"
                          onClick={() => setSelectedCandidateIds(new Set())}
                          className="rounded-lg border border-white/10 px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
                        >
                          {t("aiModels.clearSelection")}
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {batchAddModels.isPending && (
                        <button
                          type="button"
                          onClick={() => {
                            batchCancelRef.current = true;
                          }}
                          className="rounded-xl border border-amber-400/30 px-3 py-2 text-xs font-semibold text-amber-200"
                        >
                          {t("aiModels.stopCompatibility")}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={selectedCandidatesToAdd.length === 0 || batchAddModels.isPending}
                        onClick={() =>
                          batchAddModels.mutate({
                            providerId: selectedProvider,
                            models: selectedCandidatesToAdd,
                          })
                        }
                        className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                      >
                        {batchAddModels.isPending
                          ? `${t("aiModels.checkingAndAdding")} ${batchProgress.completed}/${batchProgress.total}`
                          : `${t("aiModels.checkAndAddSelected")} (${selectedCandidatesToAdd.length})`}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {batchResults.length > 0 && (
                <div className="rounded-2xl border border-white/10 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-display text-sm font-semibold">
                      {t("aiModels.checkAndAddResults")}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Pill kind="enabled">
                        {el ? "Προστέθηκαν" : "Added"}:{" "}
                        {batchResults.filter((item) => item.ok).length}
                      </Pill>
                      {batchResults.some((item) => !item.ok) && (
                        <Pill kind="failing">
                          {el ? "Απέτυχαν" : "Failed"}:{" "}
                          {batchResults.filter((item) => !item.ok).length}
                        </Pill>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 max-h-72 divide-y divide-white/5 overflow-auto rounded-xl border border-white/10">
                    {batchResults.map((result) => (
                      <div
                        key={result.id}
                        className="flex flex-wrap items-start justify-between gap-3 p-3 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-foreground">{result.name}</span>
                            {result.ok ? (
                              <Pill kind="enabled">
                                {compatibilityLabel(result.compatibilityStatus ?? "compatible")}
                              </Pill>
                            ) : (
                              <Pill kind="failing">{el ? "Απέτυχε" : "Failed"}</Pill>
                            )}
                          </div>
                          <div className="mt-0.5 break-all text-muted-foreground">{result.id}</div>
                          {result.ok ? (
                            <div className="mt-1 text-emerald-200/90">
                              {t("aiModels.modelAdded")}
                            </div>
                          ) : (
                            <div className="mt-1 break-words text-amber-200">
                              {result.error || t("aiModels.addModelError")}
                            </div>
                          )}
                        </div>
                        {!result.ok && (
                          <button
                            type="button"
                            disabled={batchAddModels.isPending}
                            onClick={() =>
                              batchAddModels.mutate({
                                providerId: selectedProvider,
                                models: [{ id: result.id, name: result.name }],
                              })
                            }
                            className="shrink-0 rounded-xl border border-white/10 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                          >
                            {t("aiModels.retry")}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <InstalledAiModelsTable
        data={data}
        onEdit={setEditing}
        onHealth={(id) => modelHealth.mutate(id)}
        manageAccess={onManageUserAccess}
      />

      <div className="glass overflow-hidden rounded-2xl border border-cyan-400/20">
        <div className="border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <AudioLines className="h-4 w-4 text-cyan-300" />
            <h3 className="font-display text-sm font-semibold">Music Analyzer</h3>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {el
              ? "Εμφάνιση μόνο μοντέλων Audio → Text με ελεγμένο συμβόλαιο εκτέλεσης Music Analyzer V2. Το catalog από μόνο του δεν αποδεικνύει πλήρη συμβατότητα· η πραγματική ανάλυση MP3 χρειάζεται χωριστή δοκιμή. Για Gemini/OpenAI ενδέχεται να γίνει μικρό live probe με κόστος."
              : "Show only Audio → Text models with a reviewed Music Analyzer V2 runtime contract. Catalog modalities alone do not prove full compatibility; a real MP3/full-report test is separate. Gemini/OpenAI discovery may run a small billable live probe."}
          </p>
        </div>
        <div className="space-y-4 p-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <select
              value={musicAnalyzerProvider}
              onChange={(e) => {
                setMusicAnalyzerProvider(e.target.value);
                musicAnalyzerProviderCheck.reset();
              }}
              className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#17131f] px-3 py-2 text-sm"
            >
              {(providersQuery.data?.providers ?? []).map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.label}
                </option>
              ))}
            </select>
            <button
              disabled={!musicAnalyzerProvider || musicAnalyzerProviderCheck.isPending}
              onClick={() => musicAnalyzerProviderCheck.mutate(musicAnalyzerProvider)}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500/15 px-4 py-2 text-sm font-semibold text-cyan-200 ring-1 ring-inset ring-cyan-400/30 disabled:opacity-50"
            >
              <SearchCheck
                className={cn("h-4 w-4", musicAnalyzerProviderCheck.isPending && "animate-pulse")}
              />
              {musicAnalyzerProviderCheck.isPending
                ? el
                  ? "Έλεγχος…"
                  : "Checking…"
                : el
                  ? "Έλεγχος για Audio → Text"
                  : "Check Audio → Text"}
            </button>
          </div>

          {musicAnalyzerModelsQuery.data?.models.some(
            (model) => model.provider === musicAnalyzerProvider,
          ) && (
            <div className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-3">
              <div className="text-sm font-semibold text-amber-200">
                {el ? "Ήδη εγκατεστημένα μοντέλα" : "Previously installed models"}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {el
                  ? "Η εγκατάσταση για την παλαιότερη έκδοση δεν πιστοποιεί συμβατότητα με V2. Τα μοντέλα δεν διαγράφονται. Όσα δεν έχουν ελεγμένο V2 adapter μπορούν να χρησιμοποιηθούν στη V1."
                  : "Earlier installation does not certify V2 compatibility. Models are not deleted. Those without reviewed V2 adapters remain available in V1."}
              </p>
              <p className="mt-1 text-xs text-amber-200/80">
                {el
                  ? "Η Επαλήθευση κάνει μικρή πιθανώς χρεώσιμη API κλήση και ελέγχει audio transport, όχι την ποιότητα ή την πλήρη αναφορά. Το χειροκίνητο checkbox επιτρέπει δοκιμαστική κλήση χωρίς επαλήθευση."
                  : "Verify uses a small potentially billable audio API probe, not a full report-quality test. Manual opt-in allows an experimental V2 call without verification."}
              </p>
              <div className="mt-2 space-y-1.5">
                {musicAnalyzerModelsQuery.data.models
                  .filter((model) => model.provider === musicAnalyzerProvider)
                  .map((model) => (
                    <div
                      key={model.provider + ":" + model.id}
                      className="flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <span className="break-all">
                        {model.label} · {model.id}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            aria-label={el ? "Χρήση στη Version 2" : "Enable in Version 2"}
                            checked={Boolean(
                              musicAnalyzerModelsQuery.data?.v2Options?.find(
                                (option) =>
                                  option.provider === model.provider && option.id === model.id,
                              )?.enabled,
                            )}
                            disabled={setAnalyzerV2Enabled.isPending || verifyAnalyzerV2.isPending}
                            onChange={(event) =>
                              setAnalyzerV2Enabled.mutate({
                                providerId: model.provider as "gemini" | "openai" | "openrouter",
                                modelId: model.id,
                                enabled: event.target.checked,
                              })
                            }
                          />
                          {el ? "Χρήση στη V2" : "Use in V2"}
                        </label>
                        <button
                          type="button"
                          disabled={verifyAnalyzerV2.isPending || setAnalyzerV2Enabled.isPending}
                          onClick={() =>
                            verifyAnalyzerV2.mutate({
                              providerId: model.provider as "gemini" | "openai" | "openrouter",
                              modelId: model.id,
                            })
                          }
                          className="rounded-lg border border-cyan-400/30 px-2.5 py-1.5 text-cyan-200 disabled:opacity-40"
                        >
                          {verifyAnalyzerV2.isPending &&
                          verifyAnalyzerV2.variables?.modelId === model.id
                            ? el
                              ? "Έλεγχος…"
                              : "Verifying…"
                            : el
                              ? "Επαλήθευση"
                              : "Verify"}
                        </button>
                        <Pill
                          kind={
                            musicAnalyzerModelsQuery.data?.v2Options?.some(
                              (option) =>
                                option.provider === model.provider &&
                                option.id === model.id &&
                                option.verified,
                            )
                              ? "healthy"
                              : "inconclusive"
                          }
                        >
                          {musicAnalyzerModelsQuery.data?.v2Options?.some(
                            (option) =>
                              option.provider === model.provider &&
                              option.id === model.id &&
                              option.verified,
                          )
                            ? el
                              ? "Audio API ελεγμένο"
                              : "Audio API verified"
                            : el
                              ? "Μη επαληθευμένο"
                              : "Unverified"}
                        </Pill>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {musicDiscovery && (
            <>
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-xl border border-white/10 bg-black/15 p-3">
                  <div className="text-xs text-muted-foreground">
                    {el ? "Μοντέλα provider" : "Provider models"}
                  </div>
                  <div className="mt-1 text-lg font-semibold">{musicDiscovery.returned}</div>
                </div>
                <div className="rounded-xl border border-cyan-400/20 bg-cyan-400/5 p-3">
                  <div className="text-xs text-muted-foreground">
                    {el ? "V2 υποψήφια" : "V2 candidates"}
                  </div>
                  <div className="mt-1 text-lg font-semibold text-cyan-200">
                    {musicDiscovery.candidates.length}
                  </div>
                </div>
                <div className="rounded-xl border border-white/10 bg-black/15 p-3">
                  <div className="text-xs text-muted-foreground">
                    {el ? "Μη επαληθευμένα / μη συμβατά" : "Unverified / incompatible"}
                  </div>
                  <div className="mt-1 text-lg font-semibold">
                    {musicDiscovery.excludedWithoutExplicitModalities}
                  </div>
                </div>
              </div>

              {musicDiscovery.candidates.length === 0 ? (
                <div className="rounded-xl border border-white/10 p-4 text-sm text-muted-foreground">
                  {el
                    ? "Δεν βρέθηκε μοντέλο με ελεγμένο συμβόλαιο Music Analyzer V2. Η συμβατότητα catalog δεν αρκεί."
                    : "No model with a reviewed Music Analyzer V2 runtime contract was found. Catalog modality support alone is insufficient."}
                </div>
              ) : (
                <div className="max-h-[520px] space-y-2 overflow-auto">
                  {musicDiscovery.candidates.map((candidate) => (
                    <div
                      key={candidate.id}
                      className="rounded-xl border border-white/10 bg-black/15 p-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-medium">{candidate.name}</div>
                          <div className="mt-1 break-all text-xs text-muted-foreground">
                            {candidate.id}
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            <Pill kind="enabled">
                              input: {candidate.inputModalities.join(", ")}
                            </Pill>
                            <Pill kind="enabled">
                              output: {candidate.outputModalities.join(", ")}
                            </Pill>
                            {candidate.contextWindow != null && (
                              <Pill kind="unknown">
                                {candidate.contextWindow.toLocaleString()} context
                              </Pill>
                            )}
                            <Pill kind={candidate.runtimeSupported ? "healthy" : "inconclusive"}>
                              {candidate.runtimeSupported
                                ? el
                                  ? "Ελεγμένο V2 adapter"
                                  : "Reviewed V2 adapter"
                                : el
                                  ? "Χρειάζεται adapter"
                                  : "Adapter required"}
                            </Pill>
                          </div>
                          <p className="mt-2 text-xs text-muted-foreground">
                            {candidate.runtimeNote}
                          </p>
                        </div>
                        <button
                          disabled={
                            candidate.installed ||
                            candidate.deprecated ||
                            !candidate.runtimeSupported ||
                            (addMusicAnalyzer.isPending &&
                              addMusicAnalyzer.variables === candidate.id)
                          }
                          onClick={() => addMusicAnalyzer.mutate(candidate.id)}
                          className="shrink-0 rounded-xl border border-cyan-400/30 px-3 py-2 text-xs font-semibold text-cyan-200 disabled:opacity-40"
                        >
                          {candidate.installed
                            ? el
                              ? "Ήδη στο Music Analyzer"
                              : "Already in Music Analyzer"
                            : el
                              ? "Προσθήκη στο Music Analyzer"
                              : "Add to Music Analyzer"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {(musicAnalyzerModelsQuery.data?.models.length ?? 0) > 0 && (
            <div className="rounded-xl border border-white/10 p-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {el ? "Πρόσθετα ενεργά μοντέλα" : "Additional active models"}
              </div>
              <div className="mt-2 space-y-1.5">
                {musicAnalyzerModelsQuery.data!.models.map((item) => (
                  <div key={item.provider + ":" + item.id} className="text-sm">
                    <span className="font-medium">{item.label}</span>
                    <span className="text-muted-foreground"> · {item.provider}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {editing && (
        <AiModelEditor
          model={editing}
          generatorDefault={data.generatorDefault}
          qualityDefault={data.qualityDefault}
          aiToolsDefault={data.aiToolsDefault}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
