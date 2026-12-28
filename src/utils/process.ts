import { spawn, spawnSync } from 'node:child_process';
import { TestForgeError } from '../types';

export interface ProcessOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  input?: string;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Output beyond this is dropped, so a runaway print loop can't exhaust memory. */
  maxOutput?: number;
}

export interface ProcessResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

/** Kill a process and everything it started. */
function killTree(pid: number): void {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

/** Run a program without a shell. Rejects only if it can't start or is cancelled. */
export function runProcess(command: string, args: string[], options: ProcessOptions): Promise<ProcessResult> {
  const { signal, timeoutMs, maxOutput = 4 * 1024 * 1024 } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new TestForgeError('Cancelled.', 'cancelled'));
      return;
    }
    const started = performance.now();
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    const chunks = { stdout: [] as Buffer[], stderr: [] as Buffer[] };
    const sizes = { stdout: 0, stderr: 0 };
    let timedOut = false;

    const stop = () => {
      if (child.pid) killTree(child.pid);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    signal?.addEventListener('abort', stop, { once: true });
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    };

    for (const name of ['stdout', 'stderr'] as const) {
      child[name].on('data', (chunk: Buffer) => {
        if (sizes[name] < maxOutput) chunks[name].push(chunk);
        sizes[name] += chunk.length;
      });
    }
    child.on('error', (error) => {
      finish();
      reject(error);
    });
    child.on('close', (code) => {
      finish();
      if (signal?.aborted) {
        reject(new TestForgeError('Cancelled.', 'cancelled'));
        return;
      }
      resolve({
        code,
        stdout: Buffer.concat(chunks.stdout).toString('utf8'),
        stderr: Buffer.concat(chunks.stderr).toString('utf8'),
        timedOut,
        durationMs: performance.now() - started,
      });
    });
    // A child that exits before reading its input closes the pipe; its exit code tells the story.
    child.stdin.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE' && error.code !== 'EOF') reject(error);
    });
    child.stdin.end(options.input ?? '');
  });
}
