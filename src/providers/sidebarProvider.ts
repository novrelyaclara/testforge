import * as vscode from 'vscode';
import { Session } from '../session';
import { connect } from '../ui/webview';

/** The TestForge view in the activity bar. */
export class SidebarProvider implements vscode.WebviewViewProvider {
  constructor(private readonly session: Session) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    const connection = connect(view.webview, this.session, 'sidebar', () => this.state());
    view.onDidDispose(() => connection.dispose());
  }

  private state() {
    const { session } = this;
    const folder = session.folder();
    const report = folder && session.coverage.report(folder);
    const functions = (report?.files ?? []).flatMap((file) =>
      file.functions.map((f) => {
        const record = folder && session.record(folder, file.path, f.qualname);
        return {
          uri: vscode.Uri.joinPath(folder!.uri, file.path).toString(),
          file: file.path,
          qualname: f.qualname,
          line: f.line,
          percent: f.percent,
          verified: record && record.hash === f.hash ? { verdict: record.verdict, killed: record.killed, valid: record.valid } : null,
        };
      }),
    );
    const { review, environment } = session;
    return {
      project: folder?.name ?? null,
      environment,
      activity: session.activity,
      note: session.coverageNote,
      coverage: report && {
        percent: report.percent,
        coveredLines: report.coveredLines,
        totalLines: report.totalLines,
        timestamp: report.timestamp,
        stale: report.files.filter((f) => f.stale).length,
      },
      functions,
      review: review && {
        qualname: review.result.qualname,
        verdict: review.result.verdict,
        decision: review.decision,
        killed: review.result.mutation?.killed ?? null,
        valid: review.result.mutation?.valid ?? null,
      },
    };
  }
}
