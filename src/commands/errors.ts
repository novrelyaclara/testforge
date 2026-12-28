import * as vscode from 'vscode';
import { Session } from '../session';
import { TestForgeError } from '../types';
import { describeError } from '../utils/logger';

/** Turn a failure into a notification that offers the next step. */
export async function showError(session: Session, error: unknown): Promise<void> {
  const code = error instanceof TestForgeError ? error.code : 'internal';
  if (code === 'cancelled') return;
  session.logger.error('Operation failed', error);
  const message = describeError(error).split('\n')[0];
  const actions: Record<string, () => unknown> = {};
  if (code === 'packages') actions['Install in Terminal'] = () => vscode.commands.executeCommand('testforge.installPackages');
  if (code === 'python') {
    actions['Open Settings'] = () => vscode.commands.executeCommand('workbench.action.openSettings', 'testforge.pythonPath');
    actions['Get Python'] = () => vscode.env.openExternal(vscode.Uri.parse('https://www.python.org/downloads/'));
  }
  if (code === 'ollama') {
    actions['Get Ollama'] = () => vscode.env.openExternal(vscode.Uri.parse('https://ollama.com/download'));
    actions['Try Again'] = () => vscode.commands.executeCommand('testforge.checkEnvironment');
  }
  if (code === 'model') actions['Select Model'] = () => vscode.commands.executeCommand('testforge.selectModel');
  actions['Show Log'] = () => vscode.commands.executeCommand('testforge.showLog');
  const choice = await vscode.window.showErrorMessage(`TestForge: ${message}`, ...Object.keys(actions));
  if (choice) await actions[choice]();
}
