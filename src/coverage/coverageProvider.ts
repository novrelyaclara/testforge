import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import * as vscode from 'vscode';
import { CoverageReport, FunctionCoverage, FunctionOutline } from '../types';
import { PythonTools } from '../utils/python';
import { exists, outline, readCoverage, runCoverage } from './functionMapper';

export interface FunctionStatus {
  outline: FunctionOutline;
  /** null when there's no coverage data for this version of the function. */
  coverage: FunctionCoverage | null;
}

/** Holds the latest coverage report of each workspace folder. */
export class CoverageProvider implements vscode.Disposable {
  private readonly reports = new Map<string, CoverageReport>();
  private readonly outlines = new Map<string, { version: number; functions: FunctionOutline[] }>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(private readonly storage: string) {}

  dispose(): void {
    this.changed.dispose();
  }

  report(folder: vscode.WorkspaceFolder): CoverageReport | undefined {
    return this.reports.get(folder.uri.fsPath);
  }

  /** Load the newest existing report: TestForge's own or one the user made with `coverage json`. */
  async load(folder: vscode.WorkspaceFolder, tools: PythonTools, coverageFile: string): Promise<boolean> {
    const root = folder.uri.fsPath;
    const candidates = [path.join(this.outputFolder(root), 'coverage.json'), path.resolve(root, coverageFile)];
    const found: { file: string; time: number }[] = [];
    for (const file of candidates) {
      if (await exists(file)) found.push({ file, time: (await fs.stat(file)).mtimeMs });
    }
    if (found.length === 0) return false;
    found.sort((a, b) => b.time - a.time);
    this.reports.set(root, await readCoverage(tools, root, found[0].file));
    this.changed.fire();
    return true;
  }

  async refresh(
    folder: vscode.WorkspaceFolder, tools: PythonTools, options: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<{ report: CoverageReport; log: string; testsFailed: boolean }> {
    const root = folder.uri.fsPath;
    const { reportFile, log, testsFailed } = await runCoverage(tools, root, this.outputFolder(root), options);
    const report = await readCoverage(tools, root, reportFile);
    this.reports.set(root, report);
    this.changed.fire();
    return { report, log, testsFailed };
  }

  /**
   * Functions in an open document with their coverage. Coverage is matched by
   * structural hash, so numbers survive edits elsewhere in the file and are
   * dropped as soon as the function itself changes.
   */
  async functions(document: vscode.TextDocument, folder: vscode.WorkspaceFolder, tools: PythonTools): Promise<FunctionStatus[]> {
    const key = document.uri.toString();
    let cached = this.outlines.get(key);
    if (cached?.version !== document.version) {
      cached = { version: document.version, functions: await outline(tools, document.getText()) };
      this.outlines.set(key, cached);
    }
    const file = relativePath(folder, document.uri);
    const known = new Map(this.report(folder)?.files.find((f) => f.path === file)?.functions.map((f) => [f.qualname, f]));
    return cached.functions.map((item) => {
      const coverage = known.get(item.qualname);
      return { outline: item, coverage: coverage?.hash === item.hash ? coverage : null };
    });
  }

  forget(document: vscode.TextDocument): void {
    this.outlines.delete(document.uri.toString());
  }

  private outputFolder(root: string): string {
    return path.join(this.storage, createHash('sha256').update(root).digest('hex').slice(0, 16));
  }
}

export function relativePath(folder: vscode.WorkspaceFolder, uri: vscode.Uri): string {
  return path.relative(folder.uri.fsPath, uri.fsPath).split(path.sep).join('/');
}

const TEST_FILE = /(^|\/)(test_[^/]*|[^/]*_test|conftest)\.py$|(^|\/)tests?\//;

export function isTestFile(relative: string): boolean {
  return TEST_FILE.test(relative);
}
