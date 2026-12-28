export interface Logger {
  info(message: string): void;
  error(message: string, error?: unknown): void;
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
