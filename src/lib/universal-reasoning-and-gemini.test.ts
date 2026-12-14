import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  getModelReasoningCapabilities,
  recommendedGeminiMaxOutputTokens,
  resolveReasoningControl,
} from "./ai-reasoning-controller.shared";
import { AiProviderHttpError, modelCaller, type ModelResult } from "./ai-provider.server";
import { withAiDispatchAdmission } from "./global-ai-usage.server";
import { trackedCaller } from "./ai-execution.server";
import { reasoningForOperation, type RegistryModel } from "./ai-model-registry.server";

type CapturedRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
};

const ENV_KEYS = [
  "GEMINI_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "XAI_API_KEY",
  "OPENROUTER_API_KEY",
  "GROQ_API_KEY",
  "DEEPSEEK_API_KEY",
  "TOGETHER_API_KEY",
  "FIREWORKS_API_KEY",
  "CEREBRAS_API_KEY",
  "NVIDIA_API_KEY",
  "MISTRAL_API_KEY",
  "PROMPTBEATS_AI_DISPATCH_DISABLED",
] as const;

let originalFetch: typeof globalThis.fetch;
let originalEnv: Record<string, string | undefined>;
let capturedRequests: CapturedRequest[];

function headersToRecord(headers: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (headers instanceof Headers) {
    headers.forEach((v, k) => {
      out[k.toLowerCase()] = v;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const [k, v] of headers) out[k.toLowerCase()] = v;
    return out;
  }
  for (const [k, v] of Object.entries(headers)) out[k.toLowerCase()] = String(v);
  return out;
}

function installMockFetch(responder: (req: CapturedRequest) => Response | Promise<Response>) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    const rawBody =
      typeof init?.body === "string"
        ? init.body
        : input instanceof Request && method !== "GET"
          ? await input.clone().text()
          : "";
    let parsedBody: Record<string, unknown> = {};
    if (rawBody) {
      try {
        parsedBody = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        parsedBody = { _raw: rawBody };
      }
    }
    const req: CapturedRequest = {
      url,
      method,
      headers: headersToRecord(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      ),
      body: parsedBody,
    };
    capturedRequests.push(req);
    return responder(req);
  }) as unknown as typeof globalThis.fetch;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function sseResponse(frames: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) {
        controller.enqueue(encoder.encode(frame));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { "content-type": "text/event-stream" },
  });
}

beforeEach(() => {
  originalFetch = globalThis.fetch;
  originalEnv = {};
  for (const key of ENV_KEYS) {
    originalEnv[key] = process.env[key];
    process.env[key] =
      key === "PROMPTBEATS_AI_DISPATCH_DISABLED" ? undefined : "test-key-local-only";
  }
  delete process.env["PROMPTBEATS_AI_DISPATCH_DISABLED"];
  capturedRequests = [];
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = originalEnv[key];
    }
  }
});

describe("Universal Reasoning Controller — serialized provider requests & Gemini compatibility", () => {
  test("1. Gemini Low / Medium / High / XHigh / Max serialize real thinkingConfig across Neon, Hydrogen, Argon, 3.8-flash and 2.5-flash", async () => {
    installMockFetch((req) => {
      if (req.url.includes("streamGenerateContent")) {
        return sseResponse([
          `data: ${JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { thought: true, text: "hidden thought" },
                    { text: '{"title":"T","tags":"G","lyrics":"L","note":"N"}' },
                  ],
                },
                finishReason: "STOP",
              },
            ],
            usageMetadata: {
              promptTokenCount: 120,
              candidatesTokenCount: 80,
              thoughtsTokenCount: 300,
              totalTokenCount: 500,
            },
          })}\n\n`,
        ]);
      }
      return jsonResponse({
        candidates: [
          {
            content: { parts: [{ text: '{"title":"T","tags":"G","lyrics":"L","note":"N"}' }] },
            finishReason: "STOP",
          },
        ],
        usageMetadata: {
          promptTokenCount: 100,
          candidatesTokenCount: 50,
          thoughtsTokenCount: 200,
          totalTokenCount: 350,
        },
      });
    });

    // Gemini 4 Neon: SSE streaming with low, medium, high, max (-> xhigh) + includeThoughts keepalive
    for (const [requested, expectedLevel, expectedEffective] of [
      ["low", "low", "low"],
      ["medium", "medium", "medium"],
      ["high", "high", "high"],
      ["max", "xhigh", "xhigh"],
    ] as const) {
      capturedRequests = [];
      const caller = modelCaller("gemini-4-neon", "gemini");
      const res = await withAiDispatchAdmission(
        () =>
          caller({
            system: "sys",
            prompt: "prompt",
            reasoningEffort: requested,
          }),
        async () => {},
      );
      expect(capturedRequests).toHaveLength(1);
      expect(capturedRequests[0]!.url).toContain("gemini-4-neon:streamGenerateContent?alt=sse");
      const genConfig = capturedRequests[0]!.body["generationConfig"] as Record<string, any>;
      expect(genConfig["thinkingConfig"]).toEqual({
        thinkingLevel: expectedLevel,
        includeThoughts: true,
      });
      expect(res.reasoning?.requested).toBe(requested);
      expect(res.reasoning?.effective).toBe(expectedEffective);
      expect(res.reasoning?.applied).toBe(true);
    }

    // Gemini 4 Hydrogen: SSE streaming with xhigh + 65,536 maxOutputTokens
    capturedRequests = [];
    const hydroCaller = modelCaller("gemini-4-hydrogen", "gemini");
    const hydroRes = await withAiDispatchAdmission(
      () => hydroCaller({ system: "sys", prompt: "prompt", reasoningEffort: "xhigh" }),
      async () => {},
    );
    expect(capturedRequests[0]!.url).toContain("gemini-4-hydrogen:streamGenerateContent?alt=sse");
    expect((capturedRequests[0]!.body["generationConfig"] as any)["thinkingConfig"]).toEqual({
      thinkingLevel: "xhigh",
      includeThoughts: true,
    });
    expect((capturedRequests[0]!.body["generationConfig"] as any)["maxOutputTokens"]).toBe(65_536);
    expect(hydroRes.reasoning?.effective).toBe("xhigh");

    // Gemini 4 Argon (SSE): medium & max (-> high), thought parts filtered out
    capturedRequests = [];
    const argonCaller = modelCaller("gemini-4-argon", "gemini");
    const argonRes = await withAiDispatchAdmission(
      () => argonCaller({ system: "sys", prompt: "prompt", reasoningEffort: "medium" }),
      async () => {},
    );
    expect(capturedRequests[0]!.url).toContain("gemini-4-argon:streamGenerateContent?alt=sse");
    expect((capturedRequests[0]!.body["generationConfig"] as any)["thinkingConfig"]).toEqual({
      thinkingLevel: "medium",
      includeThoughts: true,
    });
    expect(argonRes.text).toBe('{"title":"T","tags":"G","lyrics":"L","note":"N"}');
    expect(argonRes.usage?.reasoningTokens).toBe(300);
    expect(argonRes.usage?.outputTokens).toBe(380);

    // Gemini 3.8 Flash (SDK): medium -> thinkingLevel: "MEDIUM"
    capturedRequests = [];
    const flash38Caller = modelCaller("gemini-3.8-flash", "gemini");
    const flash38Res = await withAiDispatchAdmission(
      () => flash38Caller({ system: "sys", prompt: "prompt", reasoningEffort: "medium" }),
      async () => {},
    );
    expect((capturedRequests[0]!.body["generationConfig"] as any)["thinkingConfig"]).toEqual({
      thinkingLevel: "MEDIUM",
    });
    expect(flash38Res.reasoning?.effective).toBe("medium");

    // Gemini 2.5 Flash: none -> thinkingBudget: 0
    capturedRequests = [];
    const flash25Caller = modelCaller("gemini-2.5-flash", "gemini");
    const flash25Res = await withAiDispatchAdmission(
      () => flash25Caller({ system: "sys", prompt: "prompt", reasoningEffort: "none" }),
      async () => {},
    );
    expect((capturedRequests[0]!.body["generationConfig"] as any)["thinkingConfig"]).toEqual({
      thinkingBudget: 0,
    });
    expect(flash25Res.reasoning?.effective).toBe("none");
    expect(flash25Res.reasoning?.applied).toBe(true);
  });

  test("2. OpenAI serialized Responses API reasoning mapping (none, medium, high, max->xhigh, non-reasoning gpt-4o)", async () => {
    installMockFetch(() =>
      jsonResponse({
        id: "resp_123",
        status: "completed",
        output: [{ type: "message", content: [{ type: "output_text", text: '{"ok":true}' }] }],
        usage: {
          input_tokens: 100,
          output_tokens: 250,
          total_tokens: 350,
          output_tokens_details: { reasoning_tokens: 180 },
        },
      }),
    );

    const luna = modelCaller("gpt-5.6-luna", "openai");
    await withAiDispatchAdmission(
      () => luna({ system: "sys", prompt: "p", reasoningEffort: "medium" }),
      async () => {},
    );
    expect(capturedRequests[0]!.body["reasoning"]).toEqual({ effort: "medium" });

    capturedRequests = [];
    const resMax = await withAiDispatchAdmission(
      () => luna({ system: "sys", prompt: "p", reasoningEffort: "max" }),
      async () => {},
    );
    expect(capturedRequests[0]!.body["reasoning"]).toEqual({ effort: "xhigh" });
    expect(capturedRequests[0]!.body["max_output_tokens"]).toBe(32_768);
    expect(resMax.reasoning?.status).toBe("mapped");
    expect(resMax.reasoning?.effective).toBe("xhigh");

    capturedRequests = [];
    await withAiDispatchAdmission(
      () => luna({ system: "sys", prompt: "p", reasoningEffort: "none" }),
      async () => {},
    );
    expect(capturedRequests[0]!.body["reasoning"]).toEqual({ effort: "none" });

    // Non-reasoning model must NOT receive reasoning field
    capturedRequests = [];
    const gpt4o = modelCaller("gpt-4o", "openai");
    const res4o = await withAiDispatchAdmission(
      () => gpt4o({ system: "sys", prompt: "p", reasoningEffort: "high" }),
      async () => {},
    );
    expect(capturedRequests[0]!.body["reasoning"]).toBeUndefined();
    expect(res4o.reasoning?.status).toBe("unsupported");
    expect(res4o.reasoning?.applied).toBe(false);
  });

  test("3. Anthropic serialized Messages API reasoning mapping (Claude 5 adaptive + effort, Claude 3.7 budget, disabled, unsupported 3.5)", async () => {
    installMockFetch(() =>
      sseResponse([
        `data: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 100, output_tokens: 1 } } })}\n\n`,
        `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "plan..." } })}\n\n`,
        `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: '{"ok":true}' } })}\n\n`,
        `data: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 42 } })}\n\n`,
      ]),
    );

    const sonnet5 = modelCaller("claude-sonnet-5", "anthropic");
    const resMed = await withAiDispatchAdmission(
      () => sonnet5({ system: "sys", prompt: "p", reasoningEffort: "medium" }),
      async () => {},
    );
    expect(capturedRequests[0]!.body["thinking"]).toEqual({ type: "adaptive" });
    expect(capturedRequests[0]!.body["output_config"]).toEqual({ effort: "medium" });
    expect(resMed.text).toBe('{"ok":true}');
    expect(resMed.reasoning?.effective).toBe("medium");

    capturedRequests = [];
    const resNone = await withAiDispatchAdmission(
      () => sonnet5({ system: "sys", prompt: "p", reasoningEffort: "none" }),
      async () => {},
    );
    expect(capturedRequests[0]!.body["thinking"]).toEqual({ type: "disabled" });
    expect(capturedRequests[0]!.body["output_config"]).toBeUndefined();
    expect(resNone.reasoning?.effective).toBe("none");

    // Claude 3.7 uses budget_tokens and raises max_tokens > budget_tokens
    capturedRequests = [];
    const c37 = modelCaller("claude-3-7-sonnet-20250219", "anthropic");
    await withAiDispatchAdmission(
      () => c37({ system: "sys", prompt: "p", maxTokens: 4096, reasoningEffort: "high" }),
      async () => {},
    );
    expect(capturedRequests[0]!.body["thinking"]).toEqual({
      type: "enabled",
      budget_tokens: 16384,
    });
    expect(Number(capturedRequests[0]!.body["max_tokens"])).toBeGreaterThan(16384);

    // Claude 3.5 Sonnet does not support thinking -> omit
    capturedRequests = [];
    const c35 = modelCaller("claude-3-5-sonnet-20241022", "anthropic");
    const res35 = await withAiDispatchAdmission(
      () => c35({ system: "sys", prompt: "p", reasoningEffort: "high" }),
      async () => {},
    );
    expect(capturedRequests[0]!.body["thinking"]).toBeUndefined();
    expect(res35.reasoning?.status).toBe("unsupported");
  });

  test("4. xAI serialized Responses API mapping (low/medium/high/xhigh, max->xhigh, none unsupported)", async () => {
    installMockFetch(() =>
      jsonResponse({
        id: "xai_1",
        status: "completed",
        output: [{ type: "message", content: [{ type: "output_text", text: '{"ok":true}' }] }],
        usage: {
          input_tokens: 50,
          output_tokens: 90,
          total_tokens: 140,
          output_tokens_details: { reasoning_tokens: 40 },
        },
      }),
    );

    const grok = modelCaller("grok-4.6", "xai");
    const resMax = await withAiDispatchAdmission(
      () => grok({ system: "sys", prompt: "p", reasoningEffort: "max" }),
      async () => {},
    );
    expect(capturedRequests[0]!.url).toBe("https://api.x.ai/v1/responses");
    expect(capturedRequests[0]!.body["reasoning"]).toEqual({ effort: "xhigh" });
    expect(resMax.reasoning?.effective).toBe("xhigh");
    expect(resMax.reasoning?.status).toBe("mapped");

    // none is NOT supported on grok-4.6 -> must NOT silently substitute "low"!
    capturedRequests = [];
    const resNone = await withAiDispatchAdmission(
      () => grok({ system: "sys", prompt: "p", reasoningEffort: "none" }),
      async () => {},
    );
    expect(capturedRequests[0]!.body["reasoning"]).toBeUndefined();
    expect(resNone.reasoning?.status).toBe("unsupported");
    expect(resNone.reasoning?.applied).toBe(false);
  });

  test("5. Provider Default omits reasoning parameters across Gemini, OpenAI, Anthropic, xAI, and OpenRouter", async () => {
    installMockFetch((req) => {
      if (req.url.includes("anthropic")) {
        return sseResponse([
          `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: '{"ok":true}' } })}\n\n`,
          `data: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 10 } })}\n\n`,
        ]);
      }
      if (req.url.includes("streamGenerateContent")) {
        return sseResponse([
          `data: ${JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: "STOP" }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 },
          })}\n\n`,
        ]);
      }
      if (req.url.includes("googleapis.com")) {
        return jsonResponse({
          candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 },
        });
      }
      if (req.url.includes("/v1/responses")) {
        return jsonResponse({
          id: "resp_default",
          status: "completed",
          output: [{ type: "message", content: [{ type: "output_text", text: '{"ok":true}' }] }],
          usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 },
        });
      }
      return jsonResponse({
        choices: [{ finish_reason: "stop", message: { content: '{"ok":true}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
      });
    });

    const cases = [
      { provider: "gemini", model: "gemini-4-neon" },
      { provider: "openai", model: "gpt-5.6-luna" },
      { provider: "anthropic", model: "claude-sonnet-5" },
      { provider: "xai", model: "grok-4.6" },
      { provider: "openrouter", model: "openai/gpt-5.6-luna" },
    ] as const;

    for (const c of cases) {
      capturedRequests = [];
      const caller = modelCaller(c.model, c.provider);
      const res = await withAiDispatchAdmission(
        () => caller({ system: "sys", prompt: "p", reasoningEffort: undefined }),
        async () => {},
      );
      expect(res.reasoning?.requested).toBe("provider_default");
      expect(res.reasoning?.effective).toBeNull();
      expect(res.reasoning?.status).toBe("provider_default");
      expect(res.reasoning?.applied).toBe(false);
      const body = capturedRequests[0]!.body;
      expect(body["reasoning"]).toBeUndefined();
      expect(body["thinking"]).toBeUndefined();
      expect(body["output_config"]).toBeUndefined();
      const thinkingConfig = (body["generationConfig"] as Record<string, any> | undefined)?.[
        "thinkingConfig"
      ];
      expect(thinkingConfig?.["thinkingLevel"]).toBeUndefined();
      expect(thinkingConfig?.["thinkingBudget"]).toBeUndefined();
    }
  });

  test("6. Unsupported reasoning levels are never faked across all 13 providers", () => {
    // Gemini 4 Argon does not support xhigh or none
    expect(resolveReasoningControl("gemini", "gemini-4-argon", "xhigh")).toMatchObject({
      status: "unsupported",
      applied: false,
      effective: null,
      wire: { kind: "none" },
    });
    expect(resolveReasoningControl("gemini", "gemini-4-argon", "none")).toMatchObject({
      status: "unsupported",
      applied: false,
      effective: null,
      wire: { kind: "none" },
    });
    // Gemini 3 Pro Preview does not support medium
    expect(resolveReasoningControl("gemini", "gemini-3-pro-preview", "medium").status).toBe(
      "unsupported",
    );
    // DeepSeek reasoner has always-on reasoning without effort param
    expect(resolveReasoningControl("deepseek", "deepseek-reasoner", "low").status).toBe(
      "unsupported",
    );
    // DeepSeek chat supports none disable
    expect(resolveReasoningControl("deepseek", "deepseek-chat", "none")).toMatchObject({
      status: "applied",
      effective: "none",
      wire: { kind: "deepseek_thinking", thinking: { type: "disabled" } },
    });
    // Mistral
    expect(resolveReasoningControl("mistral", "mistral-large-latest", "high").status).toBe(
      "unsupported",
    );
    // Groq gpt-oss supports medium, llama does not
    expect(resolveReasoningControl("groq", "openai/gpt-oss-120b", "medium")).toMatchObject({
      status: "applied",
      wire: { kind: "chat_reasoning_effort", reasoning_effort: "medium" },
    });
    expect(resolveReasoningControl("groq", "llama-3.3-70b-versatile", "medium").status).toBe(
      "unsupported",
    );
    // Together, Fireworks, Cerebras, Cohere, NVIDIA
    expect(resolveReasoningControl("together", "Qwen/Qwen3-235B", "none").wire).toEqual({
      kind: "chat_template_thinking",
      chat_template_kwargs: { enable_thinking: false },
    });
    expect(
      resolveReasoningControl("fireworks", "accounts/fireworks/models/qwen3-235b", "high").wire,
    ).toEqual({
      kind: "chat_reasoning_effort",
      reasoning_effort: "high",
    });
    expect(resolveReasoningControl("cerebras", "qwen-3-32b", "none").wire).toEqual({
      kind: "cerebras_disable_reasoning",
      disable_reasoning: true,
    });
    expect(getModelReasoningCapabilities("cohere", "command-a-reasoning").supported).toBe(false);
    expect(
      resolveReasoningControl("nvidia", "nvidia/llama-3.3-nemotron-super-49b", "none").wire,
    ).toEqual({
      kind: "chat_template_thinking",
      chat_template_kwargs: { thinking: false },
    });
  });

  test("7 & 8 & 9. MAX_TOKENS exhaustion, empty response, provider HTTP error, and usage/reasoning token accounting", async () => {
    // 7. Gemini MAX_TOKENS with reasoning budget exhaustion preserves usage & marks trackedCaller success=false
    installMockFetch(() =>
      sseResponse([
        `data: ${JSON.stringify({
          candidates: [
            {
              content: { parts: [] },
              finishReason: "MAX_TOKENS",
            },
          ],
          usageMetadata: {
            promptTokenCount: 400,
            candidatesTokenCount: 0,
            thoughtsTokenCount: 32768,
            totalTokenCount: 33168,
          },
        })}\n\n`,
      ]),
    );

    const persisted: Array<{ success: boolean; usage: ModelResult["usage"] }> = [];
    const trackedGemini = trackedCaller(
      modelCaller("gemini-4-neon", "gemini"),
      "gemini",
      "gemini-4-neon",
      { userId: "u1", operation: "generate", executionId: "exec-max-tokens" },
      {
        read: async () => null,
        begin: async () => {},
        checkpoint: async () => {},
        write: async () => null,
        dispatchAdmission: async (_u, _f, fn) => withAiDispatchAdmission(fn, async () => {}),
        record: async (entry) => {
          persisted.push({ success: entry.success, usage: entry.usage });
        },
      },
    );

    const maxTokRes = await trackedGemini({
      system: "sys",
      prompt: "p",
      reasoningEffort: "high",
    });
    expect(maxTokRes.stopReason).toBe("max_tokens");
    expect(maxTokRes.text).toBe("");
    expect(maxTokRes.usage).toMatchObject({
      inputTokens: 400,
      outputTokens: 32768,
      totalTokens: 33168,
      cachedInputTokens: null,
      reasoningTokens: 32768,
      executionId: "exec-max-tokens",
    });
    expect(persisted).toHaveLength(1);
    expect(persisted[0]!.success).toBe(false);
    expect(persisted[0]!.usage?.reasoningTokens).toBe(32768);

    // 8. Empty response with finishReason=STOP must STILL record success=false in trackedCaller
    persisted.length = 0;
    installMockFetch(() =>
      sseResponse([
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: "   " }] }, finishReason: "STOP" }],
          usageMetadata: {
            promptTokenCount: 200,
            candidatesTokenCount: 5,
            thoughtsTokenCount: 150,
            totalTokenCount: 355,
          },
        })}\n\n`,
      ]),
    );
    const emptyRes = await trackedGemini({ system: "sys", prompt: "p", reasoningEffort: "low" });
    expect(emptyRes.stopReason).toBe("end_turn");
    expect(emptyRes.text.trim()).toBe("");
    expect(persisted).toHaveLength(1);
    expect(persisted[0]!.success).toBe(false);
    expect(persisted[0]!.usage?.reasoningTokens).toBe(150);

    // Provider HTTP failure throws AiProviderHttpError with exact status
    installMockFetch(() =>
      jsonResponse({ error: { code: "invalid_request_error", message: "bad param" } }, 400),
    );
    const openai = modelCaller("gpt-5.6-luna", "openai");
    await expect(
      withAiDispatchAdmission(
        () => openai({ system: "sys", prompt: "p" }),
        async () => {},
      ),
    ).rejects.toBeInstanceOf(AiProviderHttpError);
  });

  test("10. Preserves dispatch kill switch, pre-abort cancellation, and Gemini maxOutputTokens headroom", async () => {
    process.env["PROMPTBEATS_AI_DISPATCH_DISABLED"] = "true";
    const caller = modelCaller("gemini-4-neon", "gemini");
    expect(() => caller({ system: "sys", prompt: "p" })).toThrow(
      "AI generation is temporarily unavailable.",
    );
    delete process.env["PROMPTBEATS_AI_DISPATCH_DISABLED"];

    const controller = new AbortController();
    controller.abort(new Error("user cancelled"));
    let fetchCalled = false;
    installMockFetch(() => {
      fetchCalled = true;
      return jsonResponse({});
    });
    await expect(
      withAiDispatchAdmission(
        () => caller({ system: "sys", prompt: "p", abortSignal: controller.signal }),
        async () => {},
      ),
    ).rejects.toThrow();
    expect(fetchCalled).toBe(false);

    // Neon default (on_high) gets 65,536 synchronous headroom; low gets 32,768
    const neonDefault = resolveReasoningControl("gemini", "gemini-4-neon", null);
    const neonLow = resolveReasoningControl("gemini", "gemini-4-neon", "low");
    expect(recommendedGeminiMaxOutputTokens("gemini-4-neon", 8192, neonDefault)).toBe(65_536);
    expect(recommendedGeminiMaxOutputTokens("gemini-4-neon", 8192, neonLow)).toBe(32_768);
  });

  test("11. Separate Generator and Quality Check reasoning settings remain completely independent", () => {
    const model: RegistryModel = {
      id: "m1",
      provider: "gemini",
      providerModelId: "gemini-4-neon",
      displayName: "Gemini 4 Neon",
      status: "enabled",
      accessPolicy: "all_users",
      generatorCompatible: true,
      generatorEnabled: true,
      generatorReasoningEffort: "low",
      qualityCheckCompatible: true,
      qualityCheckEnabled: true,
      qualityCheckReasoningEffort: "xhigh",
    };

    expect(reasoningForOperation(model, "generator")).toBe("low");
    expect(reasoningForOperation(model, "quality_check")).toBe("xhigh");
    expect(reasoningForOperation(model, "ai_tools")).toBe("low");

    const providerDefaultModel: RegistryModel = {
      ...model,
      generatorReasoningEffort: null,
      qualityCheckReasoningEffort: "high",
    };
    expect(reasoningForOperation(providerDefaultModel, "generator")).toBeUndefined();
    expect(reasoningForOperation(providerDefaultModel, "quality_check")).toBe("high");
  });
});
