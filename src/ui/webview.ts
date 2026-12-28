import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { OPERATOR_INFO } from '../mutation/mutationOperators';
import { Session } from '../session';

/** Commands a webview may trigger. Anything else it sends is ignored. */
const ALLOWED = new Set([
  'refreshCoverage', 'generateTests', 'checkEnvironment', 'selectModel', 'installPackages', 'openReview', 'openFunction',
  'acceptTest', 'rejectTest', 'previewChanges', 'runVerification', 'showLog', 'cancel',
]);

export function connect(webview: vscode.Webview, session: Session, view: 'sidebar' | 'review', state: () => unknown): vscode.Disposable {
  const media = vscode.Uri.joinPath(session.context.extensionUri, 'media');
  webview.options = { enableScripts: true, localResourceRoots: [media] };
  webview.html = page(webview, media, view);
  const send = () => void webview.postMessage(state());
  return vscode.Disposable.from(
    session.onDidChange(send),
    webview.onDidReceiveMessage((message: { command?: unknown; args?: unknown }) => {
      if (message.command === 'ready') send();
      else if (typeof message.command === 'string' && ALLOWED.has(message.command)) {
        const args = Array.isArray(message.args) ? message.args.filter((a) => typeof a === 'string' || typeof a === 'number') : [];
        void vscode.commands.executeCommand(`testforge.${message.command}`, ...args);
      }
    }),
  );
}

function page(webview: vscode.Webview, media: vscode.Uri, view: string): string {
  const nonce = randomBytes(16).toString('base64');
  const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, name)).toString();
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${asset('main.css')}">
<title>TestForge</title>
</head>
<body data-view="${view}">
<main id="app"></main>
<script nonce="${nonce}" src="${asset('main.js')}"></script>
</body>
</html>`;
}

/** The review tab: evidence on the right, proposed tests on the left. */
export class ReviewPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | null = null;

  constructor(private readonly session: Session) {}

  open(): void {
    if (this.panel) {
      this.panel.reveal(undefined, true);
      return;
    }
    const panel = vscode.window.createWebviewPanel('testforge.review', 'TestForge Review', vscode.ViewColumn.Active, { retainContextWhenHidden: true });
    panel.iconPath = vscode.Uri.joinPath(this.session.context.extensionUri, 'assets', 'icon.png');
    const connection = connect(panel.webview, this.session, 'review', () => this.state());
    panel.onDidDispose(() => {
      connection.dispose();
      this.panel = null;
    });
    this.panel = panel;
  }

  dispose(): void {
    this.panel?.dispose();
  }

  private state() {
    const { activity, review } = this.session;
    return { activity, operators: OPERATOR_INFO, result: review?.result ?? null, decision: review?.decision ?? null };
  }
}
