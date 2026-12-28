import * as fs from 'node:fs';
import * as path from 'node:path';
import { TestForgeError } from '../types';
import { runProcess } from './process';

export interface PythonEnvironment {
  executable: string;
  version: string;
  pytest: string | null;
  coverage: string | null;
  /** Where `pip install --user` packages live. Needed because sandboxes get their own HOME. */
  userBase: string | null;
}

const PROBE = `
import json, site, sys
from importlib import metadata
def version(name):
    try:
        return metadata.version(name)
    except metadata.PackageNotFoundError:
        return None
print(json.dumps({"executable": sys.executable, "version": ".".join(map(str, sys.version_info[:3])),
  "ok": sys.version_info >= (3, 10), "pytest": version("pytest"), "coverage": version("coverage"),
  "userBase": site.getuserbase() if site.ENABLE_USER_SITE else None}))
`;

/** Interpreters to try, best first. */
export function pythonCandidates(root: string, suggested?: string): string[] {
  const bin = process.platform === 'win32' ? path.join('Scripts', 'python.exe') : path.join('bin', 'python');
  const environments = ['.venv', 'venv', 'env'].map((name) => path.join(root, name, bin)).filter((p) => fs.existsSync(p));
  const system = process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python'];
  return [...(suggested ? [suggested] : []), ...environments, ...system];
}

export async function probePython(executable: string): Promise<PythonEnvironment | null> {
  let result;
  try {
    result = await runProcess(executable, ['-c', PROBE], { timeoutMs: 20_000 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (result.code !== 0) return null;
  const { ok, ...environment } = JSON.parse(result.stdout) as PythonEnvironment & { ok: boolean };
  return ok ? environment : null;
}

/**
 * Choose an interpreter. An explicit setting is used as is. Otherwise the first
 * one that has pytest and coverage wins, then the first that is new enough.
 */
export async function findPython(root: string, options: { explicit?: string; suggested?: string } = {}): Promise<PythonEnvironment> {
  if (options.explicit) {
    const environment = await probePython(options.explicit);
    if (environment) return environment;
    throw new TestForgeError(`"testforge.pythonPath" (${options.explicit}) is not a working Python 3.10 or newer.`, 'python');
  }
  const candidates = pythonCandidates(root, options.suggested);
  let fallback: PythonEnvironment | null = null;
  for (const candidate of candidates) {
    const environment = await probePython(candidate);
    if (environment?.pytest && environment.coverage) return environment;
    fallback ??= environment;
  }
  if (fallback) return fallback;
  throw new TestForgeError(
    `No Python 3.10 or newer was found (tried ${candidates.join(', ')}). Install Python or set "testforge.pythonPath".`,
    'python',
  );
}

export function requirePackages(python: PythonEnvironment): void {
  const missing = [!python.pytest && 'pytest', !python.coverage && 'coverage'].filter(Boolean);
  if (missing.length > 0) {
    throw new TestForgeError(`${python.executable} is missing ${missing.join(' and ')}.`, 'packages');
  }
}

/** Runs TestForge's own stdlib-only analysis scripts. */
export class PythonTools {
  constructor(
    readonly python: PythonEnvironment,
    readonly scripts: string,
  ) {}

  async json<T>(script: string, args: string[], options: { input?: string; signal?: AbortSignal } = {}): Promise<T> {
    // -I isolates the helper from PYTHONPATH and from files in the working directory.
    const result = await runProcess(this.python.executable, ['-I', '-B', path.join(this.scripts, script), ...args], {
      timeoutMs: 60_000,
      maxOutput: 64 * 1024 * 1024,
      ...options,
    });
    if (result.timedOut) throw new TestForgeError(`${script} took longer than 60 seconds.`, 'internal');
    if (result.code !== 0) {
      throw new TestForgeError(result.stderr.trim().split('\n').pop() || `${script} exited with ${result.code}.`, 'internal');
    }
    return JSON.parse(result.stdout) as T;
  }
}
