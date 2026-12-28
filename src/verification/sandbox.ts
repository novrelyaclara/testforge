import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { TestForgeError } from '../types';

const SKIPPED_FOLDERS = new Set([
  '.git', '.hg', '.svn', '.venv', 'venv', 'env', 'node_modules', '__pycache__', '.pytest_cache', '.mypy_cache',
  '.ruff_cache', '.tox', '.nox', '.idea', '.vscode', 'dist', 'build', 'htmlcov', '.testforge-tmp',
]);
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_BYTES = 200 * 1024 * 1024;
/** Never copied, so generated tests can't read them from the sandbox. */
const SECRET_FILE = /^\.env(\..*)?$|\.(pem|key|p12)$/;

/** A temporary project copy. Everything generated runs in one of these. */
export class Sandbox {
  private constructor(
    /** Temporary folder that also holds reports and mutants. */
    readonly home: string,
    /** Root of the project copy. */
    readonly root: string,
  ) {}

  static async create(projectRoot: string, exclude: string[] = []): Promise<Sandbox> {
    const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'testforge-')));
    const sandbox = new Sandbox(home, path.join(home, 'project'));
    try {
      let total = 0;
      const skipped = new Set([...SKIPPED_FOLDERS, ...exclude]);
      const copy = async (from: string, to: string): Promise<void> => {
        await fs.mkdir(to, { recursive: true });
        for (const entry of await fs.readdir(from, { withFileTypes: true })) {
          const source = path.join(from, entry.name);
          if (skipped.has(entry.name) || SECRET_FILE.test(entry.name)) continue;
          if (entry.isDirectory()) {
            const isVirtualEnvironment = await fs.access(path.join(source, 'pyvenv.cfg')).then(() => true, () => false);
            if (!isVirtualEnvironment) await copy(source, path.join(to, entry.name));
          } else if (entry.isFile()) {
            // Links are not followed: they could lead back into the user's files.
            const { size } = await fs.stat(source);
            if (size > MAX_FILE_BYTES) continue;
            total += size;
            if (total > MAX_TOTAL_BYTES) {
              throw new TestForgeError('This project is too large to copy. List data folders in "testforge.sandboxExclude".', 'sandbox');
            }
            await fs.copyFile(source, path.join(to, entry.name), fs.constants.COPYFILE_FICLONE);
          }
        }
      };
      await copy(projectRoot, sandbox.root);
      return sandbox;
    } catch (error) {
      await sandbox.dispose();
      throw error;
    }
  }

  /** A separate copy of this copy, used for a single mutant. */
  async fork(name: string): Promise<Sandbox> {
    const home = path.join(this.home, name);
    await fs.cp(this.root, path.join(home, 'project'), { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
    return new Sandbox(home, path.join(home, 'project'));
  }

  async write(relative: string, content: string): Promise<string> {
    const file = path.resolve(this.root, relative);
    if (!file.startsWith(this.root + path.sep)) throw new TestForgeError(`${relative} is outside the sandbox.`, 'sandbox');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content, 'utf8');
    return file;
  }

  async dispose(): Promise<void> {
    await fs.rm(this.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
