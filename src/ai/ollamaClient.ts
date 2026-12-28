import * as http from 'node:http';
import * as https from 'node:https';
import * as os from 'node:os';
import { TestForgeError } from '../types';

export interface OllamaModel {
  name: string;
  size: number;
  parameterSize: string | null;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface ChatOptions {
  model: string;
  messages: ChatMessage[];
  /** JSON schema the reply must follow. */
  format: object;
  timeoutMs: number;
  contextLength: number;
  signal?: AbortSignal;
  onToken?: (characters: number) => void;
}

/** Coding models worth using, best first. Matched against installed model names. */
const PREFERRED = ['qwen3-coder', 'qwen2.5-coder', 'devstral', 'codestral', 'deepseek-coder-v2', 'codegemma', 'codellama', 'starcoder2'];

/** Far more than a test file needs. Without a cap, a small model stuck in a loop never stops. */
const MAX_REPLY_TOKENS = 2048;

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export function recommendedModel(memoryBytes = os.totalmem()): string {
  return memoryBytes >= 15 * 1024 ** 3 ? 'qwen2.5-coder:7b' : 'qwen2.5-coder:3b';
}

/** The best installed coding model, or null if none is a known coding model. */
export function pickModel(models: OllamaModel[]): OllamaModel | null {
  for (const family of PREFERRED) {
    const matches = models.filter((model) => model.name.startsWith(family));
    if (matches.length > 0) return matches.reduce((a, b) => (b.size > a.size ? b : a));
  }
  return null;
}

export class OllamaClient {
  private readonly base: URL;

  constructor(endpoint: string, allowRemote = false) {
    try {
      this.base = new URL(endpoint.includes('://') ? endpoint : `http://${endpoint}`);
    } catch {
      throw new TestForgeError(`"${endpoint}" is not a valid Ollama address.`, 'ollama');
    }
    if (!allowRemote && !LOOPBACK.has(this.base.hostname)) {
      throw new TestForgeError(
        `${this.base.host} is not this computer, so your code would leave it. Turn on "testforge.allowRemoteOllama" if that is intended.`,
        'ollama',
      );
    }
  }

  /** Ollama's version, or null when nothing is listening. */
  async version(): Promise<string | null> {
    try {
      return ((await this.request('GET', '/api/version', undefined, { timeoutMs: 3_000 })) as { version: string }).version;
    } catch (error) {
      if (error instanceof TestForgeError && error.code === 'ollama') return null;
      throw error;
    }
  }

  /** Installed local models. Entries that Ollama would forward to its cloud are left out. */
  async models(): Promise<OllamaModel[]> {
    const reply = (await this.request('GET', '/api/tags', undefined, { timeoutMs: 10_000 })) as {
      models?: { name: string; size?: number; remote_host?: string; details?: { parameter_size?: string } }[];
    };
    return (reply.models ?? [])
      .filter((model) => !model.remote_host && !/[:-]cloud$/.test(model.name))
      .map((model) => ({ name: model.name, size: model.size ?? 0, parameterSize: model.details?.parameter_size ?? null }));
  }

  /** Stream a chat reply and return the full text. */
  async chat(options: ChatOptions): Promise<string> {
    let text = '';
    let finished = false;
    let reason: string | undefined;
    const body = {
      model: options.model,
      messages: options.messages,
      format: options.format,
      stream: true,
      options: { temperature: 0.2, seed: 7, num_ctx: options.contextLength, num_predict: MAX_REPLY_TOKENS },
    };
    await this.request('POST', '/api/chat', body, {
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      onLine: (line) => {
        const part = JSON.parse(line) as { error?: string; done?: boolean; done_reason?: string; message?: { content?: string } };
        if (part.error) throw new TestForgeError(`Ollama: ${part.error}`, 'model');
        text += part.message?.content ?? '';
        if (part.done) {
          finished = true;
          reason = part.done_reason;
        }
        options.onToken?.(text.length);
      },
    });
    if (!finished) throw new TestForgeError('Ollama closed the connection before the reply was complete.', 'ollama');
    if (reason === 'length') throw new TestForgeError(`The model was cut off after ${text.length} characters, probably because it was repeating itself. Try again or use a larger model.`, 'model');
    return text;
  }

  private request(
    method: string,
    route: string,
    body: object | undefined,
    options: { timeoutMs: number; signal?: AbortSignal; onLine?: (line: string) => void },
  ): Promise<unknown> {
    const { signal, onLine, timeoutMs } = options;
    const url = new URL(route, this.base);
    // node:http rather than fetch: no hidden header timeout while a model loads, and no proxying.
    const transport = url.protocol === 'https:' ? https : http;
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new TestForgeError('Cancelled.', 'cancelled'));
        return;
      }
      const fail = (error: Error) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        request.destroy();
        reject(error);
      };
      const abort = () => fail(new TestForgeError('Cancelled.', 'cancelled'));
      const request = transport.request(url, { method, headers: { 'content-type': 'application/json' } }, (response) => {
        response.setEncoding('utf8');
        const ok = response.statusCode === 200;
        let buffer = '';
        response.on('data', (chunk: string) => {
          buffer += chunk;
          if (!ok || !onLine) return;
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          try {
            lines.filter((line) => line.trim()).forEach(onLine);
          } catch (error) {
            fail(error as Error);
          }
        });
        response.on('error', (error) => fail(new TestForgeError(`Lost the connection to Ollama: ${error.message}`, 'ollama')));
        response.on('end', () => {
          try {
            if (!ok) {
              const message = errorMessage(buffer) ?? `HTTP ${response.statusCode}`;
              throw new TestForgeError(`Ollama: ${message}`, response.statusCode === 404 ? 'model' : 'ollama');
            }
            if (onLine && buffer.trim()) onLine(buffer);
            const value = onLine ? undefined : JSON.parse(buffer);
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
            resolve(value);
          } catch (error) {
            fail(error as Error);
          }
        });
      });
      const timer = setTimeout(
        () => fail(new TestForgeError(`Ollama did not finish within ${timeoutMs / 1000} seconds. Try a smaller model or raise "testforge.generationTimeoutSeconds".`, 'ollama')),
        timeoutMs,
      );
      signal?.addEventListener('abort', abort, { once: true });
      request.on('error', (error) => fail(new TestForgeError(`Can't reach Ollama at ${this.base.host}: ${error.message}`, 'ollama')));
      request.end(body ? JSON.stringify(body) : undefined);
    });
  }
}

function errorMessage(body: string): string | null {
  try {
    return (JSON.parse(body) as { error?: string }).error ?? null;
  } catch {
    return null; // Not JSON: the caller reports the HTTP status instead.
  }
}
