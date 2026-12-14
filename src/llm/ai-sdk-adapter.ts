import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import { ConfigError, ProviderError } from "../core/errors.js";
import type { GenerateObjectRequest, GenerateObjectResult, LlmProvider } from "./provider.js";

const baseConfigFields = {
  model: z.string().trim().min(1),
  apiKey: z.string().trim().min(1),
  maxRetries: z.number().int().min(0).max(5).default(2),
};

export const aiSdkProviderConfigSchema = z.discriminatedUnion("provider", [
  z.object({
    provider: z.literal("openai"),
    ...baseConfigFields,
    baseUrl: z.url().optional(),
  }),
  z.object({
    provider: z.literal("anthropic"),
    ...baseConfigFields,
    baseUrl: z.url().optional(),
  }),
  z.object({
    provider: z.literal("google"),
    ...baseConfigFields,
    baseUrl: z.url().optional(),
  }),
  z.object({
    provider: z.literal("openai-compatible"),
    ...baseConfigFields,
    baseUrl: z.url(),
  }),
]);

export type AiSdkProviderConfig = z.infer<typeof aiSdkProviderConfigSchema>;

function buildLanguageModel(config: AiSdkProviderConfig): LanguageModel {
  const options = {
    apiKey: config.apiKey,
    ...(config.baseUrl !== undefined ? { baseURL: config.baseUrl } : {}),
  };

  switch (config.provider) {
    case "openai":
      return createOpenAI(options)(config.model);
    case "anthropic":
      return createAnthropic(options)(config.model);
    case "google":
      return createGoogleGenerativeAI(options)(config.model);
    case "openai-compatible":
      return createOpenAICompatible({
        name: "openai-compatible",
        apiKey: config.apiKey,
        baseURL: config.baseUrl,
      })(config.model);
  }
}

export function createAiSdkProvider(rawConfig: unknown): LlmProvider {
  const parsed = aiSdkProviderConfigSchema.safeParse(rawConfig);
  if (!parsed.success) {
    const summary = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "config"}: ${issue.message}`)
      .join("; ");
    throw new ConfigError(`Invalid LLM provider config: ${summary}`);
  }

  const config = parsed.data;
  const languageModel = buildLanguageModel(config);

  return {
    name: config.provider,
    capabilities() {
      return {
        structuredOutput: true,
        promptCaching: config.provider !== "google",
      };
    },
    async generateObject<T>(request: GenerateObjectRequest<T>, signal?: AbortSignal): Promise<GenerateObjectResult<T>> {
      try {
        const result = await generateText({
          model: languageModel,
          instructions: request.system,
          prompt: request.prompt,
          output: Output.object({
            schema: request.schema,
            ...(request.schemaName !== undefined ? { name: request.schemaName } : {}),
          }),
          maxRetries: config.maxRetries,
          ...(signal !== undefined ? { abortSignal: signal } : {}),
        });

        return {
          value: result.output,
          usage: {
            inputTokens: result.usage.inputTokens ?? 0,
            outputTokens: result.usage.outputTokens ?? 0,
          },
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown provider error";
        throw new ProviderError(`LLM generation failed (${config.provider}): ${message}`, { cause: error });
      }
    },
  };
}
