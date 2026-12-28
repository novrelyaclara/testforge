import { TargetContext, TestForgeError } from '../types';
import { ChatMessage, OllamaClient } from './ollamaClient';
import { buildPrompt, buildRepairPrompt, RESPONSE_SCHEMA } from './promptBuilder';
import { parseTestCode } from './responseParser';

export interface GenerationHooks {
  signal?: AbortSignal;
  onToken?: (characters: number) => void;
}

/** Where candidate tests come from. The pipeline treats every source the same way. */
export interface TestGenerator {
  /** Shown to the user next to every result. */
  readonly label: string;
  generate(context: TargetContext, missingLines: number, hooks: GenerationHooks): Promise<string>;
  /** Null when the source can't revise its tests. */
  repair(context: TargetContext, code: string, problem: string, hooks: GenerationHooks): Promise<string | null>;
}

export class OllamaTestGenerator implements TestGenerator {
  readonly label: string;

  constructor(
    private readonly client: OllamaClient,
    private readonly model: string,
    private readonly options: { timeoutMs: number; contextLength: number },
  ) {
    this.label = `Ollama · ${model}`;
  }

  async generate(context: TargetContext, missingLines: number, hooks: GenerationHooks): Promise<string> {
    const messages = buildPrompt(context, missingLines);
    try {
      return await this.ask(messages, hooks);
    } catch (error) {
      // One retry for a garbled or runaway reply. Connection problems and cancellation go straight to the user.
      if (!(error instanceof TestForgeError) || error.code !== 'model' || !/reply|empty|cut off/.test(error.message)) throw error;
      return this.ask([...messages, { role: 'user', content: /cut off/.test(error.message)
        ? 'Your last reply was far too long. Reply again with at most 6 short tests, in valid JSON only.'
        : `${error.message} Reply again with valid JSON only.` }], hooks);
    }
  }

  repair(context: TargetContext, code: string, problem: string, hooks: GenerationHooks): Promise<string> {
    return this.ask(buildRepairPrompt(context, code, problem), hooks);
  }

  private async ask(messages: ChatMessage[], hooks: GenerationHooks): Promise<string> {
    return parseTestCode(
      await this.client.chat({ model: this.model, messages, format: RESPONSE_SCHEMA, ...this.options, ...hooks }),
    );
  }
}

/** Tests that already exist: a draft being checked again, or hand-written ones in the demo. */
export class FixedTestGenerator implements TestGenerator {
  constructor(
    readonly label: string,
    private readonly read: (context: TargetContext) => Promise<string>,
  ) {}

  generate(context: TargetContext): Promise<string> {
    return this.read(context);
  }

  async repair(): Promise<null> {
    return null;
  }
}
