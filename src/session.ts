import * as os from 'node:os';
import * as vscode from 'vscode';
import { OllamaClient, OllamaModel, pickModel, recommendedModel } from './ai/ollamaClient';
import { CoverageProvider } from './coverage/coverageProvider';
import { Progress, TestForgeError, VerificationResult } from './types';
import { readSettings, selectedInterpreter } from './utils/configuration';
import { describeError, Logger } from './utils/logger';
import { findPython, PythonEnvironment, PythonTools } from './utils/python';

export interface EnvironmentStatus {
  python: PythonEnvironment | null;
  pythonProblem: string | null;
  ollama: string | null;
  ollamaProblem: string | null;
  models: OllamaModel[];
  model: string | null;
  recommended: string;
}

export interface Review {
  folder: vscode.WorkspaceFolder;
  result: VerificationResult;
  decision: 'pending' | 'accepted' | 'rejected';
}

/** What is remembered about a function after its tests were accepted. */
export interface VerificationRecord {
  hash: string;
  killed: number;
  valid: number;
  score: number | null;
  verdict: VerificationResult['verdict'];
  testFile: string;
}

export interface Activity {
  title: string;
  progress: Progress | null;
}

const RECORDS = 'testforge.verifications';

/** State shared by the commands and views. Views redraw when it changes. */
export class Session implements vscode.Disposable {
  readonly coverage: CoverageProvider;
  environment: EnvironmentStatus | null = null;
  activity: Activity | null = null;
  review: Review | null = null;
  coverageNote: string | null = null;
  private controller: AbortController | null = null;
  private readonly tools = new Map<string, Promise<PythonTools>>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(
    readonly context: vscode.ExtensionContext,
    readonly logger: Logger,
  ) {
    this.coverage = new CoverageProvider(context.globalStorageUri.fsPath);
    this.coverage.onDidChange(() => this.changed.fire());
  }

  dispose(): void {
    this.controller?.abort();
    this.coverage.dispose();
    this.changed.dispose();
  }

  notify(): void {
    this.changed.fire();
  }

  /** The folder of the active file, or the first one. */
  folder(uri?: vscode.Uri): vscode.WorkspaceFolder | undefined {
    const wanted = uri ?? vscode.window.activeTextEditor?.document.uri;
    return (wanted && vscode.workspace.getWorkspaceFolder(wanted)) ?? vscode.workspace.workspaceFolders?.[0];
  }

  pythonTools(folder: vscode.WorkspaceFolder): Promise<PythonTools> {
    const key = folder.uri.toString();
    let tools = this.tools.get(key);
    if (!tools) {
      tools = this.createTools(folder);
      this.tools.set(key, tools);
      // A failed lookup must not stick: the user may install Python and try again.
      tools.catch(() => this.tools.delete(key));
    }
    return tools;
  }

  private async createTools(folder: vscode.WorkspaceFolder): Promise<PythonTools> {
    const python = await findPython(folder.uri.fsPath, {
      explicit: readSettings(folder.uri).pythonPath || undefined,
      suggested: await selectedInterpreter(folder.uri),
    });
    this.logger.info(`Using Python ${python.version} at ${python.executable} (pytest ${python.pytest ?? 'missing'}, coverage ${python.coverage ?? 'missing'})`);
    return new PythonTools(python, vscode.Uri.joinPath(this.context.extensionUri, 'python').fsPath);
  }

  ollama(): OllamaClient {
    const settings = readSettings();
    return new OllamaClient(settings.ollamaEndpoint, settings.allowRemoteOllama);
  }

  /** Look at what is really installed right now. */
  async checkEnvironment(): Promise<EnvironmentStatus> {
    this.tools.clear();
    const status: EnvironmentStatus = {
      python: null, pythonProblem: null, ollama: null, ollamaProblem: null, models: [], model: null,
      recommended: recommendedModel(os.totalmem()),
    };
    const folder = this.folder();
    if (folder) {
      try {
        status.python = (await this.pythonTools(folder)).python;
        const missing = [!status.python.pytest && 'pytest', !status.python.coverage && 'coverage'].filter(Boolean);
        if (missing.length) status.pythonProblem = `Missing ${missing.join(' and ')}`;
      } catch (error) {
        status.pythonProblem = describeError(error);
      }
    }
    try {
      const client = this.ollama();
      status.ollama = await client.version();
      if (status.ollama === null) status.ollamaProblem = 'Not running';
      else {
        status.models = await client.models();
        const chosen = readSettings().model;
        status.model = chosen ? (status.models.find((m) => m.name === chosen)?.name ?? null) : (pickModel(status.models)?.name ?? null);
        if (!status.model) status.ollamaProblem = chosen ? `${chosen} is not installed` : 'No coding model installed';
      }
    } catch (error) {
      status.ollamaProblem = describeError(error);
    }
    this.environment = status;
    this.changed.fire();
    return status;
  }

  /** Run one job at a time, with progress and a working Cancel button. */
  async run<T>(title: string, work: (signal: AbortSignal, report: (progress: Progress) => void) => Promise<T>): Promise<T> {
    if (this.controller) throw new TestForgeError(`TestForge is busy: ${this.activity?.title}. Wait for it or cancel it first.`, 'internal');
    const controller = new AbortController();
    this.controller = controller;
    this.activity = { title, progress: null };
    this.changed.fire();
    let lastUpdate = 0;
    try {
      return await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: `TestForge: ${title}` },
        () =>
          work(controller.signal, (progress) => {
            const stageChanged = this.activity?.progress?.stage !== progress.stage;
            this.activity = { title, progress };
            // Token-by-token updates would flood the views.
            if (stageChanged || performance.now() - lastUpdate > 100) {
              lastUpdate = performance.now();
              this.changed.fire();
            }
          }),
      );
    } finally {
      this.controller = null;
      this.activity = null;
      this.changed.fire();
    }
  }

  cancel(): void {
    this.controller?.abort();
  }

  record(folder: vscode.WorkspaceFolder, file: string, qualname: string): VerificationRecord | undefined {
    return this.records()[recordKey(folder, file, qualname)];
  }

  async saveRecord(folder: vscode.WorkspaceFolder, file: string, qualname: string, record: VerificationRecord): Promise<void> {
    await this.context.workspaceState.update(RECORDS, { ...this.records(), [recordKey(folder, file, qualname)]: record });
    this.changed.fire();
  }

  private records(): Record<string, VerificationRecord> {
    return this.context.workspaceState.get(RECORDS, {});
  }
}

function recordKey(folder: vscode.WorkspaceFolder, file: string, qualname: string): string {
  return `${folder.name}/${file}::${qualname}`;
}
