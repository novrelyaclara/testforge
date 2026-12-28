import * as vscode from 'vscode';
import { Session } from '../session';
import { TestForgeError } from '../types';
import { readSettings } from '../utils/configuration';

/** Run the project's own tests and update every coverage number. */
export async function refreshCoverage(session: Session): Promise<void> {
  const folder = session.folder();
  if (!folder) throw new TestForgeError('Open a folder with a Python project first.', 'coverage');
  await vscode.workspace.saveAll(false);
  await session.run('Running your tests for coverage', (signal) => measure(session, folder, signal));
}

export async function measure(session: Session, folder: vscode.WorkspaceFolder, signal: AbortSignal): Promise<void> {
  const tools = await session.pythonTools(folder);
  const { report, log, testsFailed } = await session.coverage.refresh(folder, tools, {
    timeoutMs: readSettings(folder.uri).coverageTimeoutMs,
    signal,
  });
  session.logger.info(`Coverage run:\n${log}`);
  for (const problem of report.problems) session.logger.info(`Skipped ${problem.file}: ${problem.message}`);
  session.coverageNote = testsFailed ? 'Some of your own tests failed. Coverage still counts the lines they ran.' : null;
}
