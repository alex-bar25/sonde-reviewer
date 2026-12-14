import type {
  GenerateObjectRequest,
  GenerateObjectResult,
  LlmProvider,
} from "../../src/llm/provider.js";

export type FakeLlmStep =
  | {
      readonly kind: "output";
      readonly value: unknown;
      readonly inputTokens?: number;
      readonly outputTokens?: number;
    }
  | { readonly kind: "error"; readonly error: Error };

export interface RecordedCall {
  readonly system: string;
  readonly prompt: string;
  readonly schemaName: string | undefined;
  readonly aborted: boolean;
}

export class FakeLlmProvider implements LlmProvider {
  readonly name = "fake";
  readonly calls: RecordedCall[] = [];
  private readonly steps: FakeLlmStep[];
  private index = 0;

  constructor(steps: readonly FakeLlmStep[]) {
    this.steps = [...steps];
  }

  capabilities() {
    return {
      structuredOutput: true,
      promptCaching: false,
    };
  }

  async generateObject<T>(
    request: GenerateObjectRequest<T>,
    signal?: AbortSignal,
  ): Promise<GenerateObjectResult<T>> {
    this.calls.push({
      system: request.system,
      prompt: request.prompt,
      schemaName: request.schemaName,
      aborted: signal?.aborted ?? false,
    });

    if (signal?.aborted === true) {
      throw new Error("Aborted");
    }

    const step = this.steps[this.index];
    this.index += 1;
    if (step === undefined) {
      throw new Error("FakeLlmProvider ran out of scripted responses");
    }

    if (step.kind === "error") {
      throw step.error;
    }

    const parsed = await request.schema.parseAsync(step.value);
    return {
      value: parsed,
      usage: {
        inputTokens: step.inputTokens ?? 100,
        outputTokens: step.outputTokens ?? 25,
      },
    };
  }
}
