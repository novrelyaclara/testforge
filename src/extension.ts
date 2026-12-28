import * as vscode from 'vscode';
import { showError } from './commands/errors';
import { generateTests, resolveTarget } from './commands/generateTests';
import { refreshCoverage } from './commands/refreshCoverage';
import { acceptTest, PREVIEW_SCHEME, previewChanges, PreviewProvider, rejectTest } from './commands/reviewTests';
import { runVerification } from './commands/runVerification';
import { installPackages, selectModel } from './commands/setup';
import { CodeLensProvider } from './providers/codeLensProvider';
import { SidebarProvider } from './providers/sidebarProvider';
import { Session } from './session';
import { ReviewPanel } from './ui/webview';
import { readSettings } from './utils/configuration';
import { describeError, Logger } from './utils/logger';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const output = vscode.window.createOutputChannel('TestForge', { log: true });
  const logger: Logger = {
    info: (message) => output.info(message),
    error: (message, error) => output.error(`${message}: ${describeError(error)}`),
  };
  const session = new Session(context, logger);
  const panel = new ReviewPanel(session);
  const lenses = new CodeLensProvider(session);

  const command = (name: string, run: (...args: never[]) => unknown) =>
    vscode.commands.registerCommand(`testforge.${name}`, async (...args: unknown[]) => {
      try {
        await run(...(args as never[]));
      } catch (error) {
        await showError(session, error);
      }
    });

  context.subscriptions.push(
    output, session, panel,
    command('generateTests', async (uri?: string, qualname?: string) => generateTests(session, await resolveTarget(session, uri, qualname))),
    command('refreshCoverage', () => refreshCoverage(session)),
    command('runVerification', () => runVerification(session)),
    command('acceptTest', () => acceptTest(session)),
    command('rejectTest', () => rejectTest(session)),
    command('previewChanges', () => previewChanges(session)),
    command('selectModel', () => selectModel(session)),
    command('installPackages', () => installPackages(session)),
    command('checkEnvironment', () => session.checkEnvironment()),
    command('openReview', () => panel.open()),
    command('cancel', () => session.cancel()),
    command('showLog', () => output.show()),
    command('openTestFile', (uri: string) => vscode.window.showTextDocument(vscode.Uri.parse(uri))),
    command('openFunction', (uri: string, line: number) =>
      vscode.window.showTextDocument(vscode.Uri.parse(uri), { selection: new vscode.Range(line - 1, 0, line - 1, 0) })),
    vscode.window.registerWebviewViewProvider('testforge.sidebar', new SidebarProvider(session)),
    vscode.languages.registerCodeLensProvider({ language: 'python', scheme: 'file' }, lenses),
    vscode.workspace.registerTextDocumentContentProvider(PREVIEW_SCHEME, new PreviewProvider(session)),
    vscode.workspace.onDidCloseTextDocument((document) => {
      session.coverage.forget(document);
      lenses.forget(document);
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('testforge')) void session.checkEnvironment();
    }),
  );

  // Look around without running any project code.
  await session.checkEnvironment();
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    try {
      await session.coverage.load(folder, await session.pythonTools(folder), readSettings(folder.uri).coverageFile);
    } catch (error) {
      logger.error(`Could not load coverage for ${folder.name}`, error);
    }
  }
}
