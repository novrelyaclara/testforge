import * as vscode from 'vscode';
import { Session } from '../session';
import { TestForgeError } from '../types';

export async function selectModel(session: Session): Promise<void> {
  const status = await session.checkEnvironment();
  if (status.ollama === null) throw new TestForgeError(`Ollama: ${status.ollamaProblem}. Start it to see your models.`, 'ollama');
  const items: (vscode.QuickPickItem & { action: () => unknown })[] = status.models.map((model) => ({
    label: model.name,
    description: [model.parameterSize, `${(model.size / 1e9).toFixed(1)} GB`, model.name === status.model && 'in use'].filter(Boolean).join(' · '),
    action: () => vscode.workspace.getConfiguration('testforge').update('model', model.name, vscode.ConfigurationTarget.Global),
  }));
  if (!status.models.some((model) => model.name === status.recommended)) {
    items.push({
      label: `$(cloud-download) Download ${status.recommended}`,
      description: 'recommended for this computer',
      action: () => openTerminal(`ollama pull ${status.recommended}`),
    });
  }
  const picked = await vscode.window.showQuickPick(items, { title: 'Model for writing tests' });
  if (!picked) return;
  await picked.action();
  await session.checkEnvironment();
}

export async function installPackages(session: Session): Promise<void> {
  const folder = session.folder();
  if (!folder) throw new TestForgeError('Open a Python project first.', 'python');
  const { python } = await session.pythonTools(folder);
  const call = process.platform === 'win32' ? '& ' : '';
  openTerminal(`${call}"${python.executable}" -m pip install pytest coverage`);
  const done = await vscode.window.showInformationMessage('Installing pytest and coverage in the terminal.', 'Check Again');
  if (done) await session.checkEnvironment();
}

function openTerminal(command: string): void {
  const terminal = vscode.window.createTerminal('TestForge setup');
  terminal.show();
  terminal.sendText(command);
}
