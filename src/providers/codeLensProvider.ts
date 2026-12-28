import * as vscode from 'vscode';
import { isTestFile, relativePath } from '../coverage/coverageProvider';
import { Session } from '../session';
import { readSettings } from '../utils/configuration';
import { describeError } from '../utils/logger';

/** Coverage and verification status above every function. */
export class CodeLensProvider implements vscode.CodeLensProvider {
  /** Last good lenses per file, shown while the code has a syntax error. */
  private readonly previous = new Map<string, vscode.CodeLens[]>();
  readonly onDidChangeCodeLenses: vscode.Event<void>;

  constructor(private readonly session: Session) {
    this.onDidChangeCodeLenses = session.coverage.onDidChange;
  }

  forget(document: vscode.TextDocument): void {
    this.previous.delete(document.uri.toString());
  }

  async provideCodeLenses(document: vscode.TextDocument): Promise<vscode.CodeLens[]> {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    if (!folder || !readSettings(document.uri).codeLens) return [];
    const file = relativePath(folder, document.uri);
    if (isTestFile(file)) return [];
    const key = document.uri.toString();
    try {
      const functions = await this.session.coverage.functions(document, folder, await this.session.pythonTools(folder));
      const lenses = functions.flatMap(({ outline, coverage }) => {
        const range = new vscode.Range(outline.startLine - 1, 0, outline.startLine - 1, 0);
        const generate = { command: 'testforge.generateTests', arguments: [key, outline.qualname] };
        const record = this.session.record(folder, file, outline.qualname);
        const status = record?.hash === outline.hash
          ? [new vscode.CodeLens(range, {
              title: `${record.verdict === 'verified' ? '✓ Verified' : '◐ Weak tests'} · ${record.killed}/${record.valid} mutants killed`,
              command: 'testforge.openTestFile',
              arguments: [vscode.Uri.joinPath(folder.uri, record.testFile).toString()],
              tooltip: `Open ${record.testFile}`,
            })]
          : [];
        return [new vscode.CodeLens(range, { title: lensTitle(coverage?.percent, coverage !== null), ...generate }), ...status];
      });
      this.previous.set(key, lenses);
      return lenses;
    } catch (error) {
      // Half-typed code doesn't parse. Keep the last lenses and leave a trace in the log.
      this.session.logger.info(`No function outline for ${file}: ${describeError(error)}`);
      return this.previous.get(key) ?? [];
    }
  }
}

function lensTitle(percent: number | null | undefined, measured: boolean): string {
  if (!measured) return '○ Coverage unknown — Generate Tests';
  if (percent === null || percent === undefined) return '○ Not measurable by line — Generate Tests';
  if (percent === 0) return '⚠ Untested — Generate Tests';
  if (percent < 100) return `◐ ${percent}% covered — Generate Tests`;
  return '● 100% covered — Generate Tests';
}
