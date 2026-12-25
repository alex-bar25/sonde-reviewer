import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { ConfigError } from "../core/errors.js";
import { createAiSdkProvider } from "./ai-sdk-adapter.js";

const FENCE = "```";

const server = setupServer(
  http.post("https://llm.test/v1/chat/completions", () =>
    HttpResponse.json({
      id: "c1",
      object: "chat.completion",
      created: 0,
      model: "llama3",
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: { role: "assistant", content: `${FENCE}json\n{"ok":true}\n${FENCE}` },
        },
      ],
      usage: { prompt_tokens: 12, completion_tokens: 7, total_tokens: 19 },
    }),
  ),
);

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});

afterAll(() => {
  server.close();
});

describe("createAiSdkProvider", () => {
  it.each(["openai", "anthropic", "google"] as const)("creates a provider for %s", (providerName) => {
    const provider = createAiSdkProvider({
      provider: providerName,
      model: "test-model",
      apiKey: "test-key",
    });

    expect(provider.name).toBe(providerName);
    expect(provider.capabilities()).toEqual({
      structuredOutput: true,
      promptCaching: providerName !== "google",
    });
  });

  it("creates an openai-compatible provider when baseUrl is given", () => {
    const provider = createAiSdkProvider({
      provider: "openai-compatible",
      model: "llama3",
      apiKey: "local-key",
      baseUrl: "http://localhost:11434/v1",
    });

    expect(provider.name).toBe("openai-compatible");
  });

  it("reads an answer that an openai-compatible model wrapped in a code fence, and reports its token usage", async () => {
    const provider = createAiSdkProvider({
      provider: "openai-compatible",
      model: "llama3",
      apiKey: "local-key",
      baseUrl: "https://llm.test/v1",
    });

    const result = await provider.generateObject({
      system: "sys",
      prompt: "user",
      schema: z.object({ ok: z.boolean() }),
    });

    expect(result).toEqual({ value: { ok: true }, usage: { inputTokens: 12, outputTokens: 7 } });
  });

  it("throws ConfigError when openai-compatible is missing baseUrl", () => {
    expect(() =>
      createAiSdkProvider({
        provider: "openai-compatible",
        model: "llama3",
        apiKey: "local-key",
      }),
    ).toThrow(ConfigError);
  });

  it("throws ConfigError on unknown provider, blank model, or blank apiKey", () => {
    expect(() =>
      createAiSdkProvider({
        provider: "unknown",
        model: "m",
        apiKey: "k",
      }),
    ).toThrow(ConfigError);

    expect(() =>
      createAiSdkProvider({
        provider: "openai",
        model: "",
        apiKey: "k",
      }),
    ).toThrow(ConfigError);

    expect(() =>
      createAiSdkProvider({
        provider: "openai",
        model: "m",
        apiKey: "   ",
      }),
    ).toThrow(ConfigError);
  });

  it("throws ConfigError on invalid baseUrl", () => {
    expect(() =>
      createAiSdkProvider({
        provider: "openai-compatible",
        model: "m",
        apiKey: "k",
        baseUrl: "not-a-url",
      }),
    ).toThrow(ConfigError);
  });

  it("rethrows AbortError instead of wrapping in ProviderError when AbortSignal is aborted", async () => {
    const provider = createAiSdkProvider({
      provider: "openai",
      model: "test-model",
      apiKey: "test-key",
    });

    const controller = new AbortController();
    controller.abort();

    await expect(
      provider.generateObject(
        {
          system: "sys",
          prompt: "user",
          schema: z.object({ ok: z.boolean() }),
        },
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
