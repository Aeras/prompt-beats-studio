import { isModelEligibleForOperation, type RegistryModel } from "./ai-model-registry.server";

type FootballKeys = Record<string, string | undefined>;

export function footballProviderConfigured(provider: string, env: FootballKeys) {
  if (provider === "gemini") return Boolean(env["GEMINI_API_KEY"]?.trim());
  if (provider === "openrouter") return Boolean(env["OPENROUTER_API_KEY"]?.trim());
  return false;
}

export function footballModelOptions(models: RegistryModel[], env: FootballKeys) {
  return models
    .filter(
      (model) =>
        isModelEligibleForOperation(model, "ai_tools") &&
        footballProviderConfigured(model.provider, env),
    )
    .map((model) => ({
      id: model.providerModelId,
      label: model.displayName,
      provider: model.provider,
      status: model.status,
    }));
}
