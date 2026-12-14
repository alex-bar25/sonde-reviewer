import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ConfigError } from "../core/errors.js";
import { createAiSdkProvider } from "./ai-sdk-adapter.js";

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
