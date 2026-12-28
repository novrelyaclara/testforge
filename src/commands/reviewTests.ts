import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { outline } from '../coverage/functionMapper';
import { Review, Session } from '../session';
import { TestForgeError } from '../types';

export const PREVIEW_SCHEME = 'testforge-preview';

/** Serves the two sides of the diff without creating any files. */
export class PreviewProvider implements vscode.TextDocumentContentProvider {
  constructor(private readonly session: Session) {}

  provideTextDocumentContent(uri: vscode.Uri): string {
    return uri.query === 'empty' ? '' : (this.session.review?.result.code ?? '');
  }
}

function pending(session: Session): Review & { result: { code: string; testFile: string } } {
  const review = session.review;
  if (!review || review.decision !== 'pending') throw new TestForgeError('There are no tests waiting for review.', 'internal');
  if (!review.result.code || !review.result.testFile) throw new TestForgeError('These tests never ran, so there is nothing to add.', 'internal');
  return review as Review & { result: { code: string; testFile: string } };
}

let previews = 0;

export async function previewChanges(session: Session): Promise<void> {
  const { result } = pending(session);
  // A fresh authority each time, because VS Code caches virtual documents by address.
  const uri = (query: string) => vscode.Uri.from({ scheme: PREVIEW_SCHEME, authority: String(++previews), path: `/${result.testFile}`, query });
  await vscode.commands.executeCommand('vscode.diff', uri('empty'), uri('tests'), `${path.posix.basename(result.testFile)} (new file)`);
}

export async function acceptTest(session: Session): Promise<void> {
  const review = pending(session);
  const { folder, result } = review;
  if (result.verdict === 'failed') throw new TestForgeError('These tests failed verification and can\'t be added.', 'internal');

  const sourceFile = path.join(folder.uri.fsPath, result.file);
  const current = await outline(await session.pythonTools(folder), await fs.readFile(sourceFile, 'utf8'));
  if (current.find((f) => f.qualname === result.qualname)?.hash !== result.functionHash) {
    throw new TestForgeError(`${result.qualname} changed after these tests were verified. Verify them again first.`, 'internal');
  }
  if (result.verdict === 'weak') {
    const choice = await vscode.window.showWarningMessage(
      'Add these tests even though the evidence is weak?', { modal: true, detail: result.reasons.join('\n') }, 'Add Tests',
    );
    if (choice !== 'Add Tests') return;
  }
  const destination = path.join(folder.uri.fsPath, result.testFile);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  try {
    await fs.writeFile(destination, result.code, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new TestForgeError(`${result.testFile} already exists and was left alone. Verify again to get a new file name.`, 'internal');
  }
  review.decision = 'accepted';
  await session.saveRecord(folder, result.file, result.qualname, {
    hash: result.functionHash,
    killed: result.mutation?.killed ?? 0,
    valid: result.mutation?.valid ?? 0,
    score: result.mutation?.score ?? null,
    verdict: result.verdict,
    testFile: result.testFile,
  });
  const choice = await vscode.window.showInformationMessage(`TestForge added ${result.testFile}.`, 'Refresh Coverage', 'Open File');
  if (choice === 'Refresh Coverage') await vscode.commands.executeCommand('testforge.refreshCoverage');
  if (choice === 'Open File') await vscode.window.showTextDocument(vscode.Uri.file(destination));
}

export function rejectTest(session: Session): void {
  pending(session).decision = 'rejected';
  session.notify();
}
