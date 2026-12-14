import type { z } from "zod";
import type { TokenUsage } from "../core/types.js";

export interface ProviderCapabilities {
  readonly structuredOutput: boolean;
  readonly promptCaching: boolean;
}

export interface GenerateObjectRequest<T> {
  readonly system: string;
  readonly prompt: string;
  readonly schema: z.ZodType<T>;
  readonly schemaName?: string;
}

export interface GenerateObjectResult<T> {
  readonly value: T;
  readonly usage: TokenUsage;
}

export interface LlmProvider {
  readonly name: string;
  generateObject<T>(
    request: GenerateObjectRequest<T>,
    signal?: AbortSignal,
  ): Promise<GenerateObjectResult<T>>;
  capabilities(): ProviderCapabilities;
}
