import { expect, test } from "bun:test";
import type { RegistryModel } from "./ai-model-registry.server";
import { footballModelOptions, footballProviderConfigured } from "./football-models.server";

function installed(name: string): RegistryModel {
  return {
    id: null,
    provider: "gemini",
    providerModelId: `gemini-4-${name.toLowerCase()}`,
    displayName: `Gemini 4 ${name}`,
    status: "enabled",
    accessPolicy: "admin_only",
    generatorCompatible: true,
    generatorEnabled: true,
    generatorReasoningEffort: null,
    qualityCheckCompatible: false,
    qualityCheckEnabled: false,
    qualityCheckReasoningEffort: null,
  };
}

test("Football uses admin registry names and IDs even with only Gemini configured", () => {
  const models = ["Helium", "Neon", "Carbon", "Hydrogen"].map(installed);
  const options = footballModelOptions(
    [
      ...models,
      { ...installed("Argon"), status: "testing" },
      { ...installed("Disabled"), status: "disabled" },
      { ...installed("Inactive"), generatorEnabled: false },
      { ...installed("Incompatible"), generatorCompatible: false },
      { ...installed("Other"), provider: "openai" },
      { ...installed("Router"), provider: "openrouter" },
    ],
    { GEMINI_API_KEY: "offline" },
  );
  expect(options.map((option) => option.label)).toEqual([
    ...models.map((model) => model.displayName),
    "Gemini 4 Argon",
  ]);
  expect(options[0]).toEqual({
    id: "gemini-4-helium",
    label: "Gemini 4 Helium",
    provider: "gemini",
    status: "enabled",
  });
});

test("Football requires a key for the resolved provider and rejects unrelated providers", () => {
  const env = { GEMINI_API_KEY: " ", OPENROUTER_API_KEY: "offline" };
  expect(footballProviderConfigured("gemini", env)).toBe(false);
  expect(footballProviderConfigured("openai", env)).toBe(false);
  expect(footballProviderConfigured("openrouter", env)).toBe(true);
});
