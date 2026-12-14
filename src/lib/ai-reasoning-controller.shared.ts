export type ReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh" | "max";
export type RequestedReasoningEffort = ReasoningEffort | null | undefined;
export type ReasoningControlStatus = "provider_default" | "applied" | "mapped" | "unsupported";

export type GeminiThinkingLevel = "MINIMAL" | "LOW" | "MEDIUM" | "HIGH" | "XHIGH";

export type ReasoningWirePayload =
  | { kind: "none" }
  | {
      kind: "gemini_thinking_level";
      thinkingLevel: GeminiThinkingLevel;
      restThinkingLevel: Lowercase<GeminiThinkingLevel>;
    }
  | { kind: "gemini_thinking_budget"; thinkingBudget: number }
  | {
      kind: "openai_responses_reasoning";
      reasoning: { effort: "none" | "low" | "medium" | "high" | "xhigh" };
    }
  | {
      kind: "xai_responses_reasoning";
      reasoning: { effort: "low" | "medium" | "high" | "xhigh" };
    }
  | {
      kind: "anthropic_adaptive";
      thinking: { type: "adaptive" };
      outputConfig: { effort: "low" | "medium" | "high" | "max" };
    }
  | {
      kind: "anthropic_budget";
      thinking: { type: "enabled"; budget_tokens: number };
    }
  | {
      kind: "anthropic_disabled";
      thinking: { type: "disabled" };
    }
  | {
      kind: "openrouter_reasoning";
      reasoning: { enabled: false } | { effort: "none" | "low" | "medium" | "high" | "xhigh" };
    }
  | {
      kind: "chat_reasoning_effort";
      reasoning_effort: "none" | "low" | "medium" | "high";
    }
  | {
      kind: "deepseek_thinking";
      thinking: { type: "disabled" | "enabled" };
    }
  | {
      kind: "chat_template_thinking";
      chat_template_kwargs: { enable_thinking?: boolean; thinking?: boolean };
    }
  | {
      kind: "cerebras_disable_reasoning";
      disable_reasoning: true;
    };

export type ReasoningDiagnosticMetadata = {
  requested: ReasoningEffort | "provider_default";
  effective: ReasoningEffort | null;
  status: ReasoningControlStatus;
  applied: boolean;
  reason?: string | null;
};

export type ModelReasoningCapabilities = {
  provider: string;
  model: string;
  supported: boolean;
  canDisable: boolean;
  supportedLevels: readonly ReasoningEffort[];
  maxSupportedLevel: ReasoningEffort | null;
  providerDefaultBehavior:
    "provider_default" | "on_high" | "on_medium" | "on_minimal" | "always_on" | "off";
};

export type ReasoningResolution = {
  provider: string;
  model: string;
  requested: ReasoningEffort | "provider_default";
  effective: ReasoningEffort | null;
  status: ReasoningControlStatus;
  applied: boolean;
  reason: string | null;
  wire: ReasoningWirePayload;
  capabilities: ModelReasoningCapabilities;
};

type InternalRule = {
  capabilities: Omit<ModelReasoningCapabilities, "provider" | "model">;
  buildWire: (effective: ReasoningEffort) => ReasoningWirePayload;
};

const UNSUPPORTED_RULE: InternalRule = {
  capabilities: {
    supported: false,
    canDisable: false,
    supportedLevels: [],
    maxSupportedLevel: null,
    providerDefaultBehavior: "off",
  },
  buildWire: () => ({ kind: "none" }),
};

function geminiLevelWire(level: ReasoningEffort): ReasoningWirePayload {
  const upper = level.toUpperCase() as GeminiThinkingLevel;
  const lower = level.toLowerCase() as Lowercase<GeminiThinkingLevel>;
  return {
    kind: "gemini_thinking_level",
    thinkingLevel: upper,
    restThinkingLevel: lower,
  };
}

function geminiRule(model: string): InternalRule {
  const id = model.toLowerCase().replace(/^models\//, "");

  if (
    id.includes("embedding") ||
    id.includes("-tts") ||
    id.startsWith("imagen-") ||
    id.startsWith("lyria-") ||
    id.startsWith("veo-") ||
    id.startsWith("gemini-1.") ||
    id.startsWith("gemini-2.0")
  ) {
    return UNSUPPORTED_RULE;
  }

  // Gemini 4 Neon & Hydrogen: official levels low, medium, high, xhigh; default high; cannot disable.
  if (id.startsWith("gemini-4-neon") || id.startsWith("gemini-4-hydrogen")) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high", "xhigh"],
        maxSupportedLevel: "xhigh",
        providerDefaultBehavior: "on_high",
      },
      buildWire: geminiLevelWire,
    };
  }

  // Gemini 4 Argon & Carbon: official levels low, medium, high; default medium; cannot disable.
  if (id.startsWith("gemini-4-argon") || id.startsWith("gemini-4-carbon")) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "on_medium",
      },
      buildWire: geminiLevelWire,
    };
  }

  // Gemini 3 Pro Preview: official levels low, high only; default high; cannot disable.
  if (id.startsWith("gemini-3-pro")) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "on_high",
      },
      buildWire: geminiLevelWire,
    };
  }

  // Gemini 3.1 Pro Preview: official levels low, medium, high; default high; cannot disable.
  if (id.startsWith("gemini-3.1-pro")) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "on_high",
      },
      buildWire: geminiLevelWire,
    };
  }

  // Gemini 3.8 Flash, 3.6 Flash, 3.5 Flash-Lite, 3.1 Flash-Lite, 3 Flash, Robotics ER 2:
  // Support thinkingLevel (low/medium/high; some also support minimal, which is not full disable).
  if (
    id.startsWith("gemini-3.8-flash") ||
    id.startsWith("gemini-3.6-flash") ||
    id.startsWith("gemini-3.5-flash") ||
    id.startsWith("gemini-3.1-flash") ||
    id.startsWith("gemini-3-flash") ||
    id.startsWith("gemini-robotics-er-2") ||
    id.startsWith("gemini-4-")
  ) {
    const defaultBehavior = id.includes("flash-lite")
      ? "on_minimal"
      : id.startsWith("gemini-3-flash")
        ? "on_high"
        : "on_medium";
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: defaultBehavior,
      },
      buildWire: geminiLevelWire,
    };
  }

  // Gemini 2.5 Pro: thinkingBudget >= 128; cannot disable.
  if (id.startsWith("gemini-2.5-pro")) {
    const budgets: Record<string, number> = { low: 2048, medium: 8192, high: 24576 };
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "on_medium",
      },
      buildWire: (effective) => ({
        kind: "gemini_thinking_budget",
        thinkingBudget: budgets[effective] ?? 8192,
      }),
    };
  }

  // Gemini 2.5 Flash & 2.5 Flash-Lite: thinkingBudget 0 disables thinking.
  if (id.startsWith("gemini-2.5-flash")) {
    const budgets: Record<string, number> = { none: 0, low: 1024, medium: 8192, high: 24576 };
    return {
      capabilities: {
        supported: true,
        canDisable: true,
        supportedLevels: ["none", "low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: id.includes("flash-lite") ? "off" : "on_medium",
      },
      buildWire: (effective) => ({
        kind: "gemini_thinking_budget",
        thinkingBudget: budgets[effective] ?? 8192,
      }),
    };
  }

  return UNSUPPORTED_RULE;
}

function openAiRule(model: string): InternalRule {
  const id = model.toLowerCase();

  if (
    id.startsWith("gpt-4") ||
    id.startsWith("gpt-3.5") ||
    id.startsWith("gpt-audio") ||
    id.startsWith("gpt-image") ||
    id.startsWith("chatgpt-4o") ||
    id.startsWith("text-embedding") ||
    id.startsWith("whisper") ||
    id.startsWith("tts-")
  ) {
    return UNSUPPORTED_RULE;
  }

  // GPT-5.2+, GPT-5.4+, GPT-5.6+ (luna/terra/sol), GPT-6+ (astra/sol): support none, low, medium, high, xhigh.
  if (
    id.startsWith("gpt-6") ||
    id.startsWith("gpt-5.6") ||
    id.startsWith("gpt-5.4") ||
    id.startsWith("gpt-5.2") ||
    id.includes("codex")
  ) {
    return {
      capabilities: {
        supported: true,
        canDisable: true,
        supportedLevels: ["none", "low", "medium", "high", "xhigh"],
        maxSupportedLevel: "xhigh",
        providerDefaultBehavior: "provider_default",
      },
      buildWire: (effective) => ({
        kind: "openai_responses_reasoning",
        reasoning: {
          effort: effective as "none" | "low" | "medium" | "high" | "xhigh",
        },
      }),
    };
  }

  // GPT-5.1: supports none, low, medium, high.
  if (id.startsWith("gpt-5.1")) {
    return {
      capabilities: {
        supported: true,
        canDisable: true,
        supportedLevels: ["none", "low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "provider_default",
      },
      buildWire: (effective) => ({
        kind: "openai_responses_reasoning",
        reasoning: {
          effort: effective as "none" | "low" | "medium" | "high",
        },
      }),
    };
  }

  // Base GPT-5 and o-series (o1, o3, o4-mini): support low, medium, high; cannot disable with "none".
  if (id.startsWith("gpt-5") || id.startsWith("o1") || id.startsWith("o3") || id.startsWith("o4")) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "on_medium",
      },
      buildWire: (effective) => ({
        kind: "openai_responses_reasoning",
        reasoning: {
          effort: effective as "low" | "medium" | "high",
        },
      }),
    };
  }

  return UNSUPPORTED_RULE;
}

function anthropicRule(model: string): InternalRule {
  const id = model.toLowerCase();

  // Older Claude 3 / 3.5 models do not support extended thinking.
  if (
    id.startsWith("claude-3-5-") ||
    id.startsWith("claude-3.5-") ||
    id.startsWith("claude-3-haiku") ||
    id.startsWith("claude-3-sonnet") ||
    id.startsWith("claude-3-opus") ||
    id.startsWith("claude-2")
  ) {
    return UNSUPPORTED_RULE;
  }

  // Claude 4.6 and Claude 5 family (Sonnet 5, Opus 5, Fable 5, Opus 4.6, Sonnet 4.6):
  // Adaptive thinking + output_config.effort (low, medium, high, max) and thinking.type="disabled" for none.
  if (id.includes("-5") || id.includes("4-6") || id.includes("4.6")) {
    return {
      capabilities: {
        supported: true,
        canDisable: true,
        supportedLevels: ["none", "low", "medium", "high", "max"],
        maxSupportedLevel: "max",
        providerDefaultBehavior: "provider_default",
      },
      buildWire: (effective) => {
        if (effective === "none") {
          return { kind: "anthropic_disabled", thinking: { type: "disabled" } };
        }
        return {
          kind: "anthropic_adaptive",
          thinking: { type: "adaptive" },
          outputConfig: {
            effort: effective as "low" | "medium" | "high" | "max",
          },
        };
      },
    };
  }

  // Claude 3.7 Sonnet, Claude 4 / 4.1 / 4.5 family: explicit thinking budget_tokens.
  if (
    id.startsWith("claude-3-7-") ||
    id.startsWith("claude-3.7-") ||
    id.includes("-4") ||
    id.startsWith("claude-sonnet-") ||
    id.startsWith("claude-opus-") ||
    id.startsWith("claude-haiku-")
  ) {
    const budgets: Record<string, number> = { low: 2048, medium: 8192, high: 16384 };
    return {
      capabilities: {
        supported: true,
        canDisable: true,
        supportedLevels: ["none", "low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "off",
      },
      buildWire: (effective) => {
        if (effective === "none") {
          return { kind: "anthropic_disabled", thinking: { type: "disabled" } };
        }
        return {
          kind: "anthropic_budget",
          thinking: { type: "enabled", budget_tokens: budgets[effective] ?? 8192 },
        };
      },
    };
  }

  return UNSUPPORTED_RULE;
}

function xaiRule(model: string): InternalRule {
  const id = model.toLowerCase();

  if (
    id.includes("non-reasoning") ||
    id.startsWith("grok-2") ||
    id === "grok-3" ||
    id.startsWith("grok-3-fast")
  ) {
    return UNSUPPORTED_RULE;
  }

  if (id.startsWith("grok-3-mini")) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "on_medium",
      },
      buildWire: (effective) => ({
        kind: "xai_responses_reasoning",
        reasoning: { effort: effective as "low" | "high" },
      }),
    };
  }

  // Grok 4.6 / 4.7 / 4.20 / Grok 4 reasoning models
  if (id.startsWith("grok-4")) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high", "xhigh"],
        maxSupportedLevel: "xhigh",
        providerDefaultBehavior: "provider_default",
      },
      buildWire: (effective) => ({
        kind: "xai_responses_reasoning",
        reasoning: { effort: effective as "low" | "medium" | "high" | "xhigh" },
      }),
    };
  }

  return UNSUPPORTED_RULE;
}

function deepSeekRule(model: string): InternalRule {
  const id = model.toLowerCase();
  if (id.includes("reasoner") || id.includes("-r1")) {
    return {
      capabilities: {
        supported: false,
        canDisable: false,
        supportedLevels: [],
        maxSupportedLevel: null,
        providerDefaultBehavior: "always_on",
      },
      buildWire: () => ({ kind: "none" }),
    };
  }
  if (id === "deepseek-chat" || id.startsWith("deepseek-v3")) {
    return {
      capabilities: {
        supported: true,
        canDisable: true,
        supportedLevels: ["none"],
        maxSupportedLevel: null,
        providerDefaultBehavior: "provider_default",
      },
      buildWire: (effective) =>
        effective === "none"
          ? { kind: "deepseek_thinking", thinking: { type: "disabled" } }
          : { kind: "none" },
    };
  }
  return UNSUPPORTED_RULE;
}

function mistralRule(model: string): InternalRule {
  const id = model.toLowerCase();
  if (id.startsWith("magistral")) {
    return {
      capabilities: {
        supported: false,
        canDisable: false,
        supportedLevels: [],
        maxSupportedLevel: null,
        providerDefaultBehavior: "always_on",
      },
      buildWire: () => ({ kind: "none" }),
    };
  }
  return UNSUPPORTED_RULE;
}

function groqRule(model: string): InternalRule {
  const id = model.toLowerCase();
  if (id.includes("gpt-oss")) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "on_medium",
      },
      buildWire: (effective) => ({
        kind: "chat_reasoning_effort",
        reasoning_effort: effective as "low" | "medium" | "high",
      }),
    };
  }
  if (id.includes("qwen3") || id.includes("qwen-3")) {
    return {
      capabilities: {
        supported: true,
        canDisable: true,
        supportedLevels: ["none"],
        maxSupportedLevel: null,
        providerDefaultBehavior: "provider_default",
      },
      buildWire: (effective) =>
        effective === "none"
          ? { kind: "chat_reasoning_effort", reasoning_effort: "none" }
          : { kind: "none" },
    };
  }
  return UNSUPPORTED_RULE;
}

function openRouterRule(model: string): InternalRule {
  const id = model.toLowerCase();

  // Known non-reasoning models routed via OpenRouter.
  if (
    id.startsWith("openai/gpt-4") ||
    id.startsWith("openai/gpt-3.5") ||
    id.startsWith("openai/gpt-audio") ||
    id.startsWith("anthropic/claude-3.5") ||
    id.startsWith("anthropic/claude-3-") ||
    id.includes("non-reasoning") ||
    id.startsWith("google/gemini-2.0") ||
    id.startsWith("google/gemini-1.5")
  ) {
    return UNSUPPORTED_RULE;
  }

  // OpenAI GPT-5.2+/5.6+/6+ via OpenRouter
  if (
    id.startsWith("openai/gpt-6") ||
    id.startsWith("openai/gpt-5.6") ||
    id.startsWith("openai/gpt-5.4") ||
    id.startsWith("openai/gpt-5.2")
  ) {
    return {
      capabilities: {
        supported: true,
        canDisable: true,
        supportedLevels: ["none", "low", "medium", "high", "xhigh"],
        maxSupportedLevel: "xhigh",
        providerDefaultBehavior: "provider_default",
      },
      buildWire: (effective) => ({
        kind: "openrouter_reasoning",
        reasoning: {
          effort: effective as "none" | "low" | "medium" | "high" | "xhigh",
        },
      }),
    };
  }

  // Gemini 4 Neon / Hydrogen via OpenRouter
  if (id.startsWith("google/gemini-4-neon") || id.startsWith("google/gemini-4-hydrogen")) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high", "xhigh"],
        maxSupportedLevel: "xhigh",
        providerDefaultBehavior: "on_high",
      },
      buildWire: (effective) => ({
        kind: "openrouter_reasoning",
        reasoning: { effort: effective as "low" | "medium" | "high" | "xhigh" },
      }),
    };
  }

  // xAI Grok 4 reasoning via OpenRouter
  if (id.startsWith("x-ai/grok-4")) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high", "xhigh"],
        maxSupportedLevel: "xhigh",
        providerDefaultBehavior: "provider_default",
      },
      buildWire: (effective) => ({
        kind: "openrouter_reasoning",
        reasoning: { effort: effective as "low" | "medium" | "high" | "xhigh" },
      }),
    };
  }

  // Gemini 4 Argon/Carbon & Gemini 3.x via OpenRouter (cannot disable with none)
  if (
    id.startsWith("google/gemini-4-") ||
    id.startsWith("google/gemini-3") ||
    id.startsWith("google/gemini-2.5-pro")
  ) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "on_medium",
      },
      buildWire: (effective) => ({
        kind: "openrouter_reasoning",
        reasoning: { effort: effective as "low" | "medium" | "high" },
      }),
    };
  }

  // MiMo, Qwen3, DeepSeek, Anthropic 3.7+/4+/5+, Gemini 2.5 Flash, and general OpenRouter reasoning models
  return {
    capabilities: {
      supported: true,
      canDisable: true,
      supportedLevels: ["none", "low", "medium", "high"],
      maxSupportedLevel: "high",
      providerDefaultBehavior: "provider_default",
    },
    buildWire: (effective) =>
      effective === "none"
        ? { kind: "openrouter_reasoning", reasoning: { enabled: false } }
        : {
            kind: "openrouter_reasoning",
            reasoning: { effort: effective as "low" | "medium" | "high" },
          },
  };
}

function togetherRule(model: string): InternalRule {
  const id = model.toLowerCase();
  if (id.includes("gpt-oss")) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "on_medium",
      },
      buildWire: (effective) => ({
        kind: "chat_reasoning_effort",
        reasoning_effort: effective as "low" | "medium" | "high",
      }),
    };
  }
  if (id.includes("qwen3") || id.includes("deepseek-v3.1")) {
    return {
      capabilities: {
        supported: true,
        canDisable: true,
        supportedLevels: ["none"],
        maxSupportedLevel: null,
        providerDefaultBehavior: "provider_default",
      },
      buildWire: (effective) =>
        effective === "none"
          ? { kind: "chat_template_thinking", chat_template_kwargs: { enable_thinking: false } }
          : { kind: "none" },
    };
  }
  return UNSUPPORTED_RULE;
}

function fireworksRule(model: string): InternalRule {
  const id = model.toLowerCase();
  if (id.includes("gpt-oss")) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "on_medium",
      },
      buildWire: (effective) => ({
        kind: "chat_reasoning_effort",
        reasoning_effort: effective as "low" | "medium" | "high",
      }),
    };
  }
  if (id.includes("qwen3") || id.includes("deepseek-v3")) {
    return {
      capabilities: {
        supported: true,
        canDisable: true,
        supportedLevels: ["none", "low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "provider_default",
      },
      buildWire: (effective) => ({
        kind: "chat_reasoning_effort",
        reasoning_effort: effective as "none" | "low" | "medium" | "high",
      }),
    };
  }
  return UNSUPPORTED_RULE;
}

function cerebrasRule(model: string): InternalRule {
  const id = model.toLowerCase();
  if (id.includes("gpt-oss")) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "on_medium",
      },
      buildWire: (effective) => ({
        kind: "chat_reasoning_effort",
        reasoning_effort: effective as "low" | "medium" | "high",
      }),
    };
  }
  if (id.includes("qwen-3") || id.includes("qwen3")) {
    return {
      capabilities: {
        supported: true,
        canDisable: true,
        supportedLevels: ["none"],
        maxSupportedLevel: null,
        providerDefaultBehavior: "provider_default",
      },
      buildWire: (effective) =>
        effective === "none"
          ? { kind: "cerebras_disable_reasoning", disable_reasoning: true }
          : { kind: "none" },
    };
  }
  return UNSUPPORTED_RULE;
}

function cohereRule(_model: string): InternalRule {
  // Cohere does not currently have a PromptBeats generation adapter.
  return UNSUPPORTED_RULE;
}

function nvidiaRule(model: string): InternalRule {
  const id = model.toLowerCase();
  if (id.includes("gpt-oss")) {
    return {
      capabilities: {
        supported: true,
        canDisable: false,
        supportedLevels: ["low", "medium", "high"],
        maxSupportedLevel: "high",
        providerDefaultBehavior: "on_medium",
      },
      buildWire: (effective) => ({
        kind: "chat_reasoning_effort",
        reasoning_effort: effective as "low" | "medium" | "high",
      }),
    };
  }
  if (id.includes("qwen3") || id.includes("nemotron") || id.includes("deepseek-v3")) {
    return {
      capabilities: {
        supported: true,
        canDisable: true,
        supportedLevels: ["none"],
        maxSupportedLevel: null,
        providerDefaultBehavior: "provider_default",
      },
      buildWire: (effective) =>
        effective === "none"
          ? { kind: "chat_template_thinking", chat_template_kwargs: { thinking: false } }
          : { kind: "none" },
    };
  }
  return UNSUPPORTED_RULE;
}

function getRule(provider: string, model: string): InternalRule {
  switch (provider.toLowerCase()) {
    case "gemini":
      return geminiRule(model);
    case "openai":
      return openAiRule(model);
    case "anthropic":
      return anthropicRule(model);
    case "xai":
      return xaiRule(model);
    case "deepseek":
      return deepSeekRule(model);
    case "mistral":
      return mistralRule(model);
    case "groq":
      return groqRule(model);
    case "openrouter":
      return openRouterRule(model);
    case "together":
      return togetherRule(model);
    case "fireworks":
      return fireworksRule(model);
    case "cerebras":
      return cerebrasRule(model);
    case "cohere":
      return cohereRule(model);
    case "nvidia":
      return nvidiaRule(model);
    default:
      return UNSUPPORTED_RULE;
  }
}

export function getModelReasoningCapabilities(
  provider: string,
  model: string,
): ModelReasoningCapabilities {
  const rule = getRule(provider, model);
  return {
    provider,
    model,
    ...rule.capabilities,
  };
}

/**
 * Resolves a requested PromptBeats reasoning setting against exact provider + model capabilities.
 *
 * Guarantees:
 * - Provider Default (`null` / `undefined`) is NEVER silently replaced by an arbitrary level.
 * - `"none"` only disables reasoning when the provider/model genuinely supports disabling it.
 * - `"max"` maps to the model's real maximum supported level.
 * - Unsupported levels are NEVER silently faked or sent as invalid parameters; they return
 *   `status: "unsupported"`, `applied: false`, `effective: null`, and `wire: { kind: "none" }`.
 */
export function resolveReasoningControl(
  provider: string,
  model: string,
  requested: RequestedReasoningEffort,
): ReasoningResolution {
  const rule = getRule(provider, model);
  const capabilities: ModelReasoningCapabilities = {
    provider,
    model,
    ...rule.capabilities,
  };

  if (requested == null) {
    return {
      provider,
      model,
      requested: "provider_default",
      effective: null,
      status: "provider_default",
      applied: false,
      reason: null,
      wire: { kind: "none" },
      capabilities,
    };
  }

  if (!capabilities.supported) {
    return {
      provider,
      model,
      requested,
      effective: null,
      status: "unsupported",
      applied: false,
      reason: "Model does not expose configurable reasoning control.",
      wire: { kind: "none" },
      capabilities,
    };
  }

  if (requested === "none") {
    if (!capabilities.canDisable || !capabilities.supportedLevels.includes("none")) {
      return {
        provider,
        model,
        requested: "none",
        effective: null,
        status: "unsupported",
        applied: false,
        reason: "Model does not support disabling reasoning.",
        wire: { kind: "none" },
        capabilities,
      };
    }
    return {
      provider,
      model,
      requested: "none",
      effective: "none",
      status: "applied",
      applied: true,
      reason: null,
      wire: rule.buildWire("none"),
      capabilities,
    };
  }

  if (requested === "max") {
    const maxLevel = capabilities.maxSupportedLevel;
    if (!maxLevel) {
      return {
        provider,
        model,
        requested: "max",
        effective: null,
        status: "unsupported",
        applied: false,
        reason: "Model does not support configurable reasoning effort levels.",
        wire: { kind: "none" },
        capabilities,
      };
    }
    const status: ReasoningControlStatus = maxLevel === "max" ? "applied" : "mapped";
    return {
      provider,
      model,
      requested: "max",
      effective: maxLevel,
      status,
      applied: true,
      reason: maxLevel === "max" ? null : `Mapped max to model maximum (${maxLevel}).`,
      wire: rule.buildWire(maxLevel),
      capabilities,
    };
  }

  if (!capabilities.supportedLevels.includes(requested)) {
    return {
      provider,
      model,
      requested,
      effective: null,
      status: "unsupported",
      applied: false,
      reason: `Reasoning level "${requested}" is not supported by ${provider}/${model}.`,
      wire: { kind: "none" },
      capabilities,
    };
  }

  return {
    provider,
    model,
    requested,
    effective: requested,
    status: "applied",
    applied: true,
    reason: null,
    wire: rule.buildWire(requested),
    capabilities,
  };
}

export function toReasoningDiagnostic(
  resolution: ReasoningResolution,
): ReasoningDiagnosticMetadata {
  return {
    requested: resolution.requested,
    effective: resolution.effective,
    status: resolution.status,
    applied: resolution.applied,
    ...(resolution.reason ? { reason: resolution.reason } : {}),
  };
}

/**
 * Computes a safe synchronous `maxOutputTokens` budget for Gemini models.
 * Gemini counts thinking tokens + visible candidate tokens against the same
 * `maxOutputTokens` ceiling. Lowering it does not reduce thinking — it truncates
 * the visible JSON output with `finishReason: "MAX_TOKENS"`.
 */
export function recommendedGeminiMaxOutputTokens(
  model: string,
  requestedMaxTokens: number | undefined,
  resolution: ReasoningResolution,
): number {
  const baseline = requestedMaxTokens ?? 8192;
  const doubled = baseline * 2;
  const id = model.toLowerCase().replace(/^models\//, "");

  if (
    id.startsWith("gemini-4-neon") ||
    id.startsWith("gemini-4-hydrogen") ||
    id.startsWith("gemini-4-argon") ||
    id.startsWith("gemini-4-carbon")
  ) {
    const heavyThinking =
      resolution.effective === "high" ||
      resolution.effective === "xhigh" ||
      resolution.effective === "max" ||
      (resolution.status === "provider_default" &&
        resolution.capabilities.providerDefaultBehavior === "on_high");
    if (heavyThinking) {
      return Math.min(65_536, Math.max(doubled, 65_536));
    }
    return Math.min(65_536, Math.max(doubled, 32_768));
  }

  if (resolution.capabilities.supported) {
    if (resolution.effective === "none") return baseline;
    if (
      resolution.effective === "high" ||
      resolution.effective === "xhigh" ||
      (resolution.status === "provider_default" &&
        resolution.capabilities.providerDefaultBehavior === "on_high")
    ) {
      return Math.min(65_536, Math.max(doubled, 32_768));
    }
    return Math.min(65_536, Math.max(doubled, 16_384));
  }

  return doubled;
}
