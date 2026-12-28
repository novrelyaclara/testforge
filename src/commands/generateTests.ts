import * as vscode from 'vscode';
import { OllamaTestGenerator, TestGenerator } from '../ai/testGenerator';
import { relativePath } from '../coverage/coverageProvider';
import { outline } from '../coverage/functionMapper';
import { Session } from '../session';
import { FunctionCoverage, TestForgeError } from '../types';
import { readSettings } from '../utils/configuration';
import { requirePackages } from '../utils/python';
import { verifyFunction } from '../verification/pipeline';
import { measure } from './refreshCoverage';

export interface Target {
  uri: vscode.Uri;
  qualname: string;
}

/** The function named by a CodeLens or list row, or the one under the cursor. */
export async function resolveTarget(session: Session, uri?: string, qualname?: string): Promise<Target> {
  if (uri && qualname) return { uri: vscode.Uri.parse(uri), qualname };
  const editor = vscode.window.activeTextEditor;
  const folder = editor && vscode.workspace.getWorkspaceFolder(editor.document.uri);
  if (!editor || !folder || editor.document.languageId !== 'python') {
    throw new TestForgeError('Open a Python file from your project and put the cursor in a function.', 'internal');
  }
  const functions = await outline(await session.pythonTools(folder), editor.document.getText());
  const line = editor.selection.active.line + 1;
  const current = functions.find((f) => f.startLine <= line && line <= f.endLine);
  if (current) return { uri: editor.document.uri, qualname: current.qualname };
  const picked = await vscode.window.showQuickPick(functions.map((f) => f.qualname), { title: 'Generate tests for which function?' });
  if (!picked) throw new TestForgeError('Cancelled.', 'cancelled');
  return { uri: editor.document.uri, qualname: picked };
}

export async function generateTests(session: Session, target: Target): Promise<void> {
  const status = await session.checkEnvironment();
  if (status.ollama === null) {
    throw new TestForgeError(
      status.ollamaProblem === 'Not running'
        ? `Ollama is not running at ${readSettings().ollamaEndpoint}. Start it, or install it if you haven't.`
        : status.ollamaProblem ?? 'Ollama is not available.',
      'ollama',
    );
  }
  if (!status.model) {
    throw new TestForgeError(`${status.ollamaProblem}. Try "ollama pull ${status.recommended}", or select another model.`, 'model');
  }
  const settings = readSettings(target.uri);
  const generator = new OllamaTestGenerator(session.ollama(), status.model, {
    timeoutMs: settings.generationTimeoutMs,
    contextLength: settings.contextLength,
  });
  await verify(session, target, generator);
}

/** Run the full pipeline and open the review. */
export async function verify(session: Session, target: Target, generator: TestGenerator): Promise<void> {
  const folder = vscode.workspace.getWorkspaceFolder(target.uri);
  if (!folder) throw new TestForgeError('This file is not part of the open project.', 'internal');
  await saveIfNeeded(target.uri);
  const tools = await session.pythonTools(folder);
  requirePackages(tools.python);
  const file = relativePath(folder, target.uri);

  await session.run(target.qualname, async (signal, report) => {
    session.review = null;
    await vscode.commands.executeCommand('testforge.openReview');
    let baseline = await findBaseline(session, target, folder, file);
    if (!baseline) {
      report({ stage: 'context', message: 'Running your tests to get a coverage baseline' });
      await measure(session, folder, signal);
      baseline = await findBaseline(session, target, folder, file);
    }
    if (!baseline) {
      throw new TestForgeError(`coverage.py reported nothing for ${file}. Check the "omit" and "source" options in your coverage settings.`, 'coverage');
    }
    const result = await verifyFunction({
      tools, root: folder.uri.fsPath, file, baseline, generator, settings: readSettings(target.uri), signal, onProgress: report,
    });
    session.logger.info(`${result.qualname}: ${result.verdict}. ${result.reasons.join(' ')}\n${result.log}`);
    session.review = { folder, result, decision: 'pending' };
  });
}

async function findBaseline(session: Session, target: Target, folder: vscode.WorkspaceFolder, file: string): Promise<FunctionCoverage | null> {
  const recorded = session.coverage.report(folder)?.files.find((f) => f.path === file);
  if (!recorded) return null;
  const document = await vscode.workspace.openTextDocument(target.uri);
  const current = await outline(await session.pythonTools(folder), document.getText());
  const wanted = current.find((f) => f.qualname === target.qualname);
  if (!wanted) throw new TestForgeError(`${target.qualname} is no longer in ${file}.`, 'internal');
  const known = recorded.functions.find((f) => f.qualname === target.qualname);
  // Line numbers must match too, because coverage is compared line by line.
  return known && known.hash === wanted.hash && known.line === wanted.line && known.endLine === wanted.endLine ? known : null;
}

async function saveIfNeeded(uri: vscode.Uri): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri);
  if (!document.isDirty) return;
  const choice = await vscode.window.showWarningMessage('TestForge tests the saved version of this file.', { modal: true }, 'Save and Continue');
  if (choice !== 'Save and Continue') throw new TestForgeError('Cancelled.', 'cancelled');
  if (!(await document.save())) throw new TestForgeError('The file could not be saved.', 'internal');
}
